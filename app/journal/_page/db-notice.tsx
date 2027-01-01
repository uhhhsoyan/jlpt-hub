/** What the journal shows when the database can't be read: the fix, not a stack trace. */
export function DbNotice({ detail, raw }: { detail: string; raw: string }) {
  const message = /DATABASE_URL/i.test(raw) ? (
    <>
      Add <code>DATABASE_URL</code> to <code>.env.local</code> and run <code>npm run db:push</code> (see SETUP.md).
    </>
  ) : /relation .* does not exist|42P01|undefined_table/i.test(raw) ? (
    <>
      Database connected, but the journal tables don&apos;t exist yet. Run <code>npm run db:push</code>, then reload.
    </>
  ) : (
    <>Couldn&apos;t read the journal: {detail}</>
  );
  return (
    <div className="mx-auto max-w-[680px] px-6 py-10">
      <p role="alert" className="border-l-2 border-shu-mark py-1 pl-3 text-sm text-ink">
        {message}
      </p>
    </div>
  );
}
