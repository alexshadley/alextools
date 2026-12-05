// Models a Fetch chat can run on, all served by DeepInfra's OpenAI-compatible API. A chat picks
// its model before its first message and keeps it. Prices are DeepInfra's USD per 1M tokens,
// shown in the model picker; actual charges come from each response's usage.estimated_cost.
export const MODELS = [
  {
    id: 'deepseek-ai/DeepSeek-V4.1-Flash',
    name: 'DeepSeek V4.1 Flash',
    inputPrice: 0.14,
    outputPrice: 0.42,
    params: { reasoning_effort: 'medium', temperature: 1, top_p: 0.95 },
  },
  {
    id: 'Qwen/Qwen3.8-27B',
    name: 'Qwen3.8 27B',
    inputPrice: 0.15,
    outputPrice: 1.875,
    params: { reasoning_effort: 'medium', temperature: 0.6, top_p: 0.95, top_k: 20 },
  },
];

export const DEFAULT_MODEL = MODELS[0].id;

/** The catalog entry for a model id; unknown or missing ids (chats before models) get the default. */
export function modelFor(id) {
  return MODELS.find((model) => model.id === id) ?? MODELS[0];
}

export function isModel(id) {
  return MODELS.some((model) => model.id === id);
}

/** The catalog without request parameters, for the model picker. */
export function publicModels() {
  return MODELS.map(({ id, name, inputPrice, outputPrice }) => ({ id, name, inputPrice, outputPrice }));
}
