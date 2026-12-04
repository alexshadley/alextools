import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import Home from './page';
import Fetch from './fetch/page';
import Dungeon from './dungeon-game/page';
import Rogue from './space-roguelike/page';
import Tracker from './alcohol-tracker/layout';
import Sessions from './alcohol-tracker/page';
import { SessionView } from './alcohol-tracker/components/session-view';
import { AddDrinkView } from './alcohol-tracker/components/add-drink-view';
import './globals.css';

const Arborcade = lazy(() => import('./arborcade/page'));

function page() {
  const path = location.pathname.replace(/\/$/, '');
  if (path === '/fetch') return <Fetch />;
  if (path === '/dungeon-game') return <Dungeon />;
  if (path === '/space-roguelike') return <Rogue />;
  if (path === '/arborcade') return <Suspense><Arborcade /></Suspense>;
  if (path === '/alcohol-tracker') return <Tracker><Sessions /></Tracker>;
  const session = /^\/alcohol-tracker\/session\/([^/]+)(\/add)?$/.exec(path);
  if (session) {
    const id = decodeURIComponent(session[1]);
    return <Tracker>{session[2] ? <AddDrinkView id={id} /> : <SessionView id={id} />}</Tracker>;
  }
  return <Home />;
}

createRoot(document.getElementById('root')!).render(page());
