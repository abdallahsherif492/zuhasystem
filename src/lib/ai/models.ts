/**
 * The models the system may use: free ones only. The owner pays for none, so a paid one is refused where the call is made
 * (openrouter.ts), whatever is written in the settings. Free models are often busy or down for a while: every question has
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
export const isFree = (id: string) => id.endsWith(":free");
export const modelOf = (id: string) => FREE_MODELS.find(m => m.id === id);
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
