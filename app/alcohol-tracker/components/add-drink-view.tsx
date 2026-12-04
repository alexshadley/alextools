import { useHydrated, useProfile, useSession } from '../lib/storage';
import { DrinkForm } from './drink-form';

export function AddDrinkView({ id }: { id: string }) {
  const hydrated = useHydrated();
  const session = useSession(id);
  const profile = useProfile();
  const back = `/alcohol-tracker/session/${id}`;

  if (!hydrated) return null;
  if (!session) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-zinc-500">Session not found.</p>
        <a href="/alcohol-tracker/" className="text-zinc-900 underline underline-offset-4">
          ← Back to sessions
        </a>
      </div>
    );
  }

  return (
    <>
      <header className="flex flex-col gap-2">
        <a href={back} className="text-sm text-zinc-500">
          ← {session.name}
        </a>
        <h1 className="text-2xl font-semibold tracking-tight">Add a drink</h1>
      </header>
      <DrinkForm sessionId={id} drinks={session.drinks} profile={profile} stomach={session.stomach} onAdded={() => location.assign(back)} />
    </>
  );
}
