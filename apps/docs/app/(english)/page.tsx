import Link from 'next/link';

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-4 px-6 text-center">
      <meta httpEquiv="refresh" content="0;url=/docs" />
      <h1 className="text-2xl font-semibold">KomaBot Documentation</h1>
      <p className="text-sm text-fd-muted-foreground">
        Redirecting to the documentation home page.
      </p>
      <Link href="/docs" className="text-sm font-medium underline underline-offset-4">
        Open documentation
      </Link>
    </main>
  );
}
