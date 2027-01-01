/** The journal's paper ground under this page (docs/plans/11-journal-v2.md); the page itself is unchanged. */
export default function JournalPaperLayout({ children }: { children: React.ReactNode }) {
  return <div className="j-paper min-h-[calc(100dvh-var(--app-topbar-h))]">{children}</div>;
}
