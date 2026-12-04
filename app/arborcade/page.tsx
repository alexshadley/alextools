import { Game } from './components/Game';
import './arborcade.css';

export default function Arborcade() {
  return (
    <div className="arborcade fixed inset-0 flex flex-col overflow-hidden bg-zinc-50 text-zinc-900">
      <Game />
    </div>
  );
}
