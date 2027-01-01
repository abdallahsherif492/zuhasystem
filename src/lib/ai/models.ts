/**
 * The models the system may use: free ones only. The owner pays for none, so a paid one is refused where the call is made
 * (openrouter.ts), whatever is written in the settings. The one exception is Claude on the owner's own key, which only they
 * switch on (claude.ts). Free models are often busy or down for a while: every question has
 * a line of them, and the next answers when one does not.
 */
export interface FreeModel { id: string; label: string; /** It reads pictures. */ sees?: boolean; /** It refuses to answer without thinking first. */ thinks?: boolean; /** Good for sorting, not for writing to people. */ mute?: boolean }

/** In the order they are tried. Tested 27 Dec 2026 on the finder's own questions: Nemotron 3.5 Super chose the tools and rated the posts as the paid ones did. */
export const FREE_MODELS: FreeModel[] = [
    { id: "nvidia/nemotron-3-ultra-550b-a55b:free", label: "Nemotron 3 Ultra" },
    { id: "particle-ai/particle-1:free", label: "Particle 1", sees: true },
    { id: "nvidia/nemotron-3.5-super-vl:free", label: "Nemotron 3.5 Super", sees: true },
    { id: "z-ai/glm-5.3:free", label: "GLM 5.3", thinks: true },
    { id: "prime-intellect/intellect-4:free", label: "Intellect 4", thinks: true },
    { id: "nvidia/nemotron-3.5-lightning:free", label: "Nemotron 3.5 Lightning", mute: true },
    { id: "google/gemma-4-31b-it:free", label: "Gemma 4", sees: true },
];
/** Claude, by the owner's key. In dollars a million words' parts, 10 Dec 2026. */
export interface ClaudeModel { id: string; label: string; note: string; in: number; out: number; /** What it has read before, a moment ago. */ cached: number }
export const CLAUDE_MODELS: ClaudeModel[] = [
    { id: "claude-opus-5-6", label: "Opus 5.6", note: "الأقوى", in: 4, out: 20, cached: 0.2 },
    { id: "claude-sonnet-5-6", label: "Sonnet 5.6", note: "قوي، وبنص السعر", in: 2, out: 10, cached: 0.1 },
    { id: "claude-haiku-5-5", label: "Haiku 5.5", note: "الأسرع والأرخص بكتير", in: 0.1, out: 0.5, cached: 0.01 },
];
/** About what it would cost, in dollars, by what this system sent in December 2026: a question to the assistant, and a month of «منتجات جديدة» with every post's picture looked at. */
export const claudeCost = (m: ClaudeModel) => ({ question: (36_000 * m.in + 6_000 * m.out) / 1e6, month: 30 * (290_000 * m.in + 85_000 * m.out) / 1e6 });
export const claudeModel = (id: unknown) => CLAUDE_MODELS.find(m => m.id === id);
export const isFree = (id: string) => id.endsWith(":free");
export const modelOf = (id: string): { label: string; thinks?: boolean } | undefined => FREE_MODELS.find(m => m.id === id) ?? (claudeModel(id) ? { label: `Claude ${claudeModel(id)!.label}` } : undefined);
/** Those that may write to people, the chosen one first. */
export const TALKERS = FREE_MODELS.filter(m => !m.mute);
export const talkersOf = (first?: string | null) => lineOf(first).filter(id => TALKERS.some(m => m.id === id));
/** Of the free ones, the one whose Egyptian reads like a person's, and that does not make numbers up (31 Dec 2026, the owner's own questions side by side). */
export const WRITER = "particle-ai/particle-1:free";
/** Who answers: the first of the list looks for things and calls the tools; what people read is written by WRITER when it is free. One chosen by the owner writes as well. */
export const writersOf = (first?: string | null) => !first || first === FREE_MODELS[0].id ? [WRITER, ...talkersOf(first).filter(id => id !== WRITER)] : talkersOf(first);
/** The line for a question, the chosen one first. */
export const lineOf = (first?: string | null, sees = false) => {
    const all = FREE_MODELS.filter(m => !sees || m.sees), head = all.find(m => m.id === first);
    return (head ? [head, ...all.filter(m => m !== head)] : all).map(m => m.id);
};
