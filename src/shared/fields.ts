import type * as T from "./types.ts";

export interface FieldInfo {
  key: string;
  label: string;
  isList: boolean;
  /** The question that the planner asks when Claude is off. */
  ask: string;
  /** Claude never suggests a change to this field, because only you know if it is true. */
  yoursOnly?: boolean;
}

/** The fields that a conversation can develop, in the order of the questions. */
export const FIELDS: Record<T.Subject, FieldInfo[]> = {
  persona: [
    { key: "problems", label: "Pains", isList: true, ask: "What did the last few people in this role complain about? Write one on each line, in their words if you can." },
    { key: "challenges", label: "Challenges", isList: true, ask: "Why have they not fixed these problems already? Think of rules, other departments, systems and money." },
    { key: "opportunities", label: "Where you can help", isList: true, ask: "What could somebody from outside do for them in the first three months?" },
    { key: "measures", label: "Measured on", isList: true, ask: "Which numbers does their manager ask about?" },
    { key: "responsibilities", label: "What they do", isList: false, ask: "What does this person own? One or two sentences." },
    { key: "titles", label: "Job titles", isList: true, ask: "Which job titles have you seen for this role? One on each line." },
    { key: "notes", label: "Your notes", isList: false, ask: "What do you know about this role that is not here yet?" },
  ],
  offering: [
    { key: "problem", label: "Problem it solves", isList: false, ask: "Which problem does it solve? Describe it as the buyer would, without its name." },
    { key: "signs", label: "Signs of need", isList: true, ask: "What could you read or hear that shows a company needs this? One on each line." },
    { key: "poorFit", label: "When it is a poor fit", isList: true, ask: "When would you advise a company not to buy it?" },
    { key: "proof", label: "Proof", isList: true, ask: "Which results can you prove? Write only what a client would confirm.", yoursOnly: true },
    { key: "useful", label: "Something useful you can send", isList: false, ask: 'What could you send that helps even if they never buy? Complete the sentence "I can send you ...".' },
    { key: "question", label: "Opening question", isList: false, ask: "Which question starts a good conversation about this?" },
    { key: "keywords", label: "Keywords", isList: true, ask: "Which words would a company use in its own documents when it has this problem?" },
    { key: "size", label: "Typical size", isList: false, ask: "How long does it usually take, or what does it usually cost?" },
  ],
  industry: [
    { key: "pressures", label: "Pressures", isList: true, ask: "What makes this industry difficult at the moment? One on each line." },
    { key: "personas", label: "Personas", isList: true, ask: "Who decides, influences or blocks a purchase here? Write one job title on each line." },
    { key: "departments", label: "Departments", isList: true, ask: "Which departments do these companies have?" },
    { key: "summary", label: "Summary", isList: false, ask: "How do these companies earn money, and what do they publish about themselves?" },
  ],
};
