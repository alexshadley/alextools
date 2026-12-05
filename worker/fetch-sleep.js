// The sleep tool pauses a Fetch run with a Workflow step.sleep. The Workflow handles it in its
// main loop rather than inside a step, because a step cannot sleep. A sleeping instance uses no
// CPU time, so the wait itself is not billed.

export const SLEEP_TOOL = 'sleep';
export const MAX_SLEEP_MINUTES = 60;
const MAX_REASON = 200;

export const SLEEP_TOOLS = [
  {
    type: 'function',
    function: {
      name: SLEEP_TOOL,
      description: `Pause this run for up to ${MAX_SLEEP_MINUTES} minutes, then continue where you left off. Use it to wait for something to happen, such as an email arriving or a page updating, before checking again. The user sees that you are sleeping and can stop the run.`,
      parameters: {
        type: 'object',
        properties: {
          minutes: {
            type: 'number',
            exclusiveMinimum: 0,
            maximum: MAX_SLEEP_MINUTES,
            description: `How long to sleep, in minutes (up to ${MAX_SLEEP_MINUTES}). Fractions are allowed.`,
          },
          reason: { type: 'string', description: 'A short note for the user on what you are waiting for.' },
        },
        required: ['minutes'],
        additionalProperties: false,
      },
    },
  },
];

/** Returns { seconds, reason } for valid arguments, or { error }. */
export function parseSleep(rawArguments) {
  let args;
  try {
    args = JSON.parse(rawArguments || '{}');
  } catch {
    return { error: 'The sleep arguments were not valid JSON.' };
  }
  const minutes = args?.minutes;
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) {
    return { error: 'minutes must be a positive number.' };
  }
  if (minutes > MAX_SLEEP_MINUTES) {
    return { error: `You can sleep for at most ${MAX_SLEEP_MINUTES} minutes at a time.` };
  }
  const reason = typeof args.reason === 'string' ? args.reason.trim().slice(0, MAX_REASON) : '';
  return { seconds: Math.max(1, Math.round(minutes * 60)), reason };
}
