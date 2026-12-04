import { RegisterServiceWorker } from './components/register-sw';

export default function AlcoholTrackerLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="min-h-screen bg-white text-zinc-900 [padding-bottom:env(safe-area-inset-bottom)] [padding-top:env(safe-area-inset-top)]">
      <RegisterServiceWorker />
      <div className="mx-auto flex max-w-md flex-col gap-6 px-4 py-6">{children}</div>
    </div>
  );
}
