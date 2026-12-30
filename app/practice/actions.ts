"use server";

import { rm } from "node:fs/promises";
import path from "node:path";
import { revalidatePath } from "next/cache";
import { eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { practiceSessions, practiceQuestions, questionItems, observations } from "@/lib/db/schema";
import { extractQuestions, type PracticeImage } from "@/lib/practice-extract";
import { resolveTags } from "@/lib/resolve-items";
import { deleteStoredFiles } from "@/lib/storage";
import { loadImageAsBase64 } from "@/lib/image-fetch";
import { validateUploadSet } from "@/lib/upload-paths";
import { getStudySourceBySlug } from "@/lib/study-sources-db";
import type { QuestionTag } from "@/lib/types";
import { errChain, firstLine } from "@/app/workshop/db-error";
import { requireActionSession } from "@/lib/auth";

export type CreateSessionResult = { ok: true; sessionId: string } | { ok: false; error: string };

/** What the new-session form sends: its fields, plus the photos it already uploaded. */
export interface CreateSessionInput {
  label: string;
  sourceSlug?: string;
  sourceName?: string;
  /** YYYY-MM-DD; today when empty. */
  takenAt?: string;
  /**
   * Stored paths from app/_upload/upload-image.ts, in page order: Blob URLs, or local
   * `/practice/<id>/page-N.jpg` paths without BLOB_READ_WRITE_TOKEN. The shared `<id>`, made
   * by the form, becomes the session id.
   */
  imagePaths: string[];
}

/**
 * Photos arrive as URLs, never bytes: the form downscales and uploads them first (Next caps a
 * server action body at 1 MB). Every early failure deletes those uploads, so an abandoned
 * session leaves nothing behind in storage.
 */
export async function createSession(input: CreateSessionInput): Promise<CreateSessionResult> {
  await requireActionSession();
  const upload = validateUploadSet(input?.imagePaths, "practice");
  if (!upload.ok) return { ok: false, error: upload.error };
  const { id: sessionId, paths: imagePaths } = upload;
  // A replayed id must not reach the cleanup below: those photos belong to the existing session.
  try {
    const [taken] = await getDb().select({ id: practiceSessions.id }).from(practiceSessions).where(eq(practiceSessions.id, sessionId));
    if (taken) return { ok: false, error: "Those photos already belong to a session. Reload the page and try again." };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
  const fail = async (error: string): Promise<CreateSessionResult> => {
    await deleteStoredFiles(imagePaths);
    return { ok: false, error };
  };

  const label = String(input.label ?? "").trim();
  if (!label) return fail("Give this session a label.");

  // Catalog source from the picker (slug) plus free-text detail (lesson / page) kept in source_name.
  const sourceSlug = String(input.sourceSlug ?? "").trim();
  const sourceNameRaw = String(input.sourceName ?? "").trim();
  const sourceName = sourceNameRaw || null;
  let source: { id: string; name: string } | null = null;
  if (sourceSlug) {
    try {
      const row = await getStudySourceBySlug(sourceSlug);
      if (!row) return fail("That source is no longer in the catalog — reload and pick again.");
      source = { id: row.id, name: row.name };
    } catch (e) {
      return fail(humanize(e));
    }
  }
  const extractionHint = [source?.name, sourceName].filter(Boolean).join(" ") || undefined;

  const takenAtRaw = String(input.takenAt ?? "").trim();
  const takenAt = takenAtRaw ? new Date(takenAtRaw) : new Date();
  if (Number.isNaN(takenAt.getTime())) return fail("That date doesn't look right.");

  try {
    // Read back through the one loader the journal uses too; it rejects anything but JPEG/PNG/WebP.
    const images: PracticeImage[] = await Promise.all(imagePaths.map((p) => loadImageAsBase64(p)));

    const extracted = (await extractQuestions(images, { sourceName: extractionHint, label })).sort(
      (a, b) => a.number - b.number,
    );

    const allTags = extracted.flatMap((q) => q.tags);
    const resolved = await resolveTags(allTags);
    let cursor = 0;
    const questionsWithTags = extracted.map((q) => {
      const tags: QuestionTag[] = resolved.slice(cursor, cursor + q.tags.length);
      cursor += q.tags.length;
      return { ...q, tags };
    });

    const db = getDb();

    await db.insert(practiceSessions).values({
      id: sessionId,
      label,
      sourceId: source?.id ?? null,
      sourceName,
      status: "review",
      imagePaths,
      takenAt,
    });

    // Insert questions one at a time (not a single multi-row insert) so each `.returning()`
    // id is unambiguously tied back to that question's own tags for the questionItems insert
    // below — a multi-row INSERT...RETURNING's row order isn't guaranteed by the SQL standard.
    const questionItemRows: { questionId: string; itemId: string; role: "tested" }[] = [];
    for (let i = 0; i < questionsWithTags.length; i++) {
      const q = questionsWithTags[i];
      const isCorrect =
        q.correctChoice != null && q.userChoice != null ? q.correctChoice === q.userChoice : null;

      const [row] = await db
        .insert(practiceQuestions)
        .values({
          sessionId,
          number: q.number ?? i + 1,
          section: q.section,
          stem: q.stem,
          choices: q.choices,
          correctChoice: q.correctChoice,
          userChoice: q.userChoice,
          isCorrect,
          explanation: q.explanation || null,
          tags: q.tags,
        })
        .returning({ id: practiceQuestions.id });

      for (const tag of q.tags) {
        if (tag.itemId) questionItemRows.push({ questionId: row.id, itemId: tag.itemId, role: "tested" });
      }
    }

    if (questionItemRows.length > 0) {
      await db.insert(questionItems).values(questionItemRows);
    }

    revalidatePath("/practice");
    return { ok: true, sessionId };
  } catch (e) {
    await deleteStoredFiles(imagePaths);
    return { ok: false, error: humanize(e) };
  }
}

export type UpdateQuestionResult = { ok: true } | { ok: false; error: string };

export interface QuestionPatch {
  userChoice?: number | null;
  correctChoice?: number | null;
}

export async function updateQuestion(questionId: string, patch: QuestionPatch): Promise<UpdateQuestionResult> {
  await requireActionSession();
  try {
    const db = getDb();
    const [existing] = await db
      .select({
        sessionId: practiceQuestions.sessionId,
        userChoice: practiceQuestions.userChoice,
        correctChoice: practiceQuestions.correctChoice,
      })
      .from(practiceQuestions)
      .where(eq(practiceQuestions.id, questionId));
    if (!existing) return { ok: false, error: "That question no longer exists." };

    const userChoice = patch.userChoice !== undefined ? patch.userChoice : existing.userChoice;
    const correctChoice = patch.correctChoice !== undefined ? patch.correctChoice : existing.correctChoice;
    const isCorrect = userChoice != null && correctChoice != null ? userChoice === correctChoice : null;

    await db
      .update(practiceQuestions)
      .set({ userChoice, correctChoice, isCorrect })
      .where(eq(practiceQuestions.id, questionId));

    revalidatePath(`/practice/${existing.sessionId}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

export type ConfirmSessionResult = { ok: true } | { ok: false; error: string };

export async function confirmSession(sessionId: string): Promise<ConfirmSessionResult> {
  await requireActionSession();
  try {
    const db = getDb();
    const [session] = await db.select().from(practiceSessions).where(eq(practiceSessions.id, sessionId));
    if (!session) return { ok: false, error: "Session not found." };

    // Idempotent re-confirm: clear any observations this session previously wrote.
    await db.execute(
      sql`DELETE FROM observations WHERE source = 'practice' AND meta->>'sessionId' = ${sessionId}`,
    );

    const questions = await db
      .select({ id: practiceQuestions.id, isCorrect: practiceQuestions.isCorrect })
      .from(practiceQuestions)
      .where(eq(practiceQuestions.sessionId, sessionId));

    const gradedIds = questions.filter((q) => q.isCorrect !== null).map((q) => q.id);
    if (gradedIds.length > 0) {
      const isCorrectByQuestion = new Map(questions.map((q) => [q.id, q.isCorrect]));
      const qItems = await db
        .select({ questionId: questionItems.questionId, itemId: questionItems.itemId })
        .from(questionItems)
        .where(inArray(questionItems.questionId, gradedIds));

      if (qItems.length > 0) {
        await db.insert(observations).values(
          qItems.map((qi) => ({
            itemId: qi.itemId,
            source: "practice" as const,
            kind: "answer" as const,
            correct: isCorrectByQuestion.get(qi.questionId) ?? null,
            occurredAt: session.takenAt,
            meta: { sessionId, questionId: qi.questionId },
          })),
        );
      }
    }

    await db.update(practiceSessions).set({ status: "confirmed" }).where(eq(practiceSessions.id, sessionId));

    revalidatePath("/practice");
    revalidatePath(`/practice/${sessionId}`);
    revalidatePath("/library");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: humanize(e) };
  }
}

// Bound with the row id via `deleteSession.bind(null, id)` in a <form action>.
export async function deleteSession(sessionId: string): Promise<void> {
  await requireActionSession();
  try {
    const db = getDb();
    const [session] = await db
      .select({ imagePaths: practiceSessions.imagePaths })
      .from(practiceSessions)
      .where(eq(practiceSessions.id, sessionId));

    await db.delete(practiceSessions).where(eq(practiceSessions.id, sessionId));
    await db.execute(
      sql`DELETE FROM observations WHERE source = 'practice' AND meta->>'sessionId' = ${sessionId}`,
    );
    if (session) await deleteStoredFiles(session.imagePaths);
    // Harmless leftover for pre-Blob sessions whose images were never uploaded.
    await rm(path.join(process.cwd(), "public", "practice", sessionId), { recursive: true, force: true }).catch(
      () => {},
    );
    revalidatePath("/practice");
  } catch {
    // Best-effort, mirrors workshop's remove() — a failed delete just leaves the row;
    // the list reflects true DB state on next render.
  }
}

function humanize(e: unknown): string {
  const msg = errChain(e);
  if (/api[_-]?key|authentication|401/i.test(msg)) {
    return "Claude API key missing or invalid — set ANTHROPIC_API_KEY in .env.local.";
  }
  if (/DATABASE_URL/i.test(msg)) {
    return "Database not configured — set DATABASE_URL in .env.local.";
  }
  if (/relation .* does not exist|does not exist|42P01|undefined_table/i.test(msg)) {
    return "Database is connected but the table doesn't exist yet — run `npm run db:push`.";
  }
  return firstLine(msg);
}
