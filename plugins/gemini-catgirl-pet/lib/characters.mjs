/**
 * Shared 10-character AI gijinka catalog matching obsidian-prism's mascot bar.
 * Strict allowlist used by state-engine.mjs, sidecars/pet/main.mjs, and tests.
 */
export const DEFAULT_CHARACTER_ID = 'gemini';

export const CHARACTER_ORDER = Object.freeze([
  'grok-q',
  'kimi-q',
  'qwen-q',
  'xuelong-dragon',
  'claude-q',
  'gemini',
  'deepseek-whale-chan',
  'glm-q',
  'hunyuan-q',
  'minimax-q',
]);

export const CHARACTERS = Object.freeze({
  'grok-q': Object.freeze({
    id: 'grok-q',
    slot: 'grok',
    label: 'Grok 金发娘',
    prismFile: 'grok-q.webp',
  }),
  'kimi-q': Object.freeze({
    id: 'kimi-q',
    slot: 'kimi',
    label: 'Kimi 月娘',
    prismFile: 'kimi-q.webp',
  }),
  'qwen-q': Object.freeze({
    id: 'qwen-q',
    slot: 'qwen',
    label: 'Qwen 千问娘',
    prismFile: 'qwen-q.webp',
  }),
  'xuelong-dragon': Object.freeze({
    id: 'xuelong-dragon',
    slot: 'gpt',
    label: 'GPT 白龙娘',
    prismFile: 'gpt-xuelong.webp',
  }),
  'claude-q': Object.freeze({
    id: 'claude-q',
    slot: 'claude',
    label: 'Claude 橙娘',
    prismFile: 'claude-orange.webp',
  }),
  gemini: Object.freeze({
    id: 'gemini',
    slot: 'cat',
    label: 'Gemini 猫娘',
    prismFile: 'gemini-neko.webp',
  }),
  'deepseek-whale-chan': Object.freeze({
    id: 'deepseek-whale-chan',
    slot: 'clawd',
    label: 'DeepSeek 鲸鱼娘',
    prismFile: 'deepseek-whale-chan.webp',
  }),
  'glm-q': Object.freeze({
    id: 'glm-q',
    slot: 'glm',
    label: 'GLM 狐娘',
    prismFile: 'glm-q.webp',
  }),
  'hunyuan-q': Object.freeze({
    id: 'hunyuan-q',
    slot: 'hunyuan',
    label: '混元娘',
    prismFile: 'hunyuan-q.webp',
  }),
  'minimax-q': Object.freeze({
    id: 'minimax-q',
    slot: 'minimax',
    label: 'MiniMax 海螺娘',
    prismFile: 'minimax-q.webp',
  }),
});

export function isValidCharacterId(id) {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(CHARACTERS, id);
}

export function getCharacterMeta(id) {
  return isValidCharacterId(id) ? CHARACTERS[id] : CHARACTERS[DEFAULT_CHARACTER_ID];
}
