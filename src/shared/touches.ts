import type { Channel, Message, Touch } from "./types.ts";

type Step = Pick<Touch, "channel" | "day" | "purpose">;

const FIRST = "Explain why I am writing now, and ask one question.";
const INVITE = "Put a name to the email. No request.";
const USEFUL = "Send something useful whether or not there is a reply.";
const LAST = "Close the conversation, and ask for the right person.";
const CALL = "Ask the question from the first email by phone. Leave a short voicemail if nobody answers.";

/** Plans that a new campaign can start from. The first one is the suggestion. */
export const STARTERS: { id: string; name: string; steps: Step[] }[] = [
  { id: "mixed", name: "Email and LinkedIn", steps: [
    { channel: "email", day: 0, purpose: FIRST }, { channel: "linkedin_invite", day: 3, purpose: INVITE },
    { channel: "email", day: 7, purpose: USEFUL }, { channel: "email", day: 12, purpose: LAST },
  ] },
  { id: "calls", name: "Email, LinkedIn and phone", steps: [
    { channel: "email", day: 0, purpose: FIRST }, { channel: "linkedin_invite", day: 2, purpose: INVITE }, { channel: "phone", day: 5, purpose: CALL },
    { channel: "email", day: 8, purpose: USEFUL }, { channel: "linkedin", day: 12, purpose: "Continue on LinkedIn with one new point." },
    { channel: "phone", day: 15, purpose: "Call again at another time of day." }, { channel: "email", day: 20, purpose: LAST },
  ] },
  { id: "email", name: "Email only", steps: [
    { channel: "email", day: 0, purpose: FIRST }, { channel: "email", day: 5, purpose: USEFUL }, { channel: "email", day: 12, purpose: LAST },
  ] },
  { id: "empty", name: "Start with nothing", steps: [] },
];

/** Used for a new touch when the person gives no purpose. */
export const PURPOSE: Record<Touch["channel"], string> = {
  email: "Give one new reason to answer.", linkedin_invite: INVITE, linkedin: "Continue on LinkedIn with one new point.", phone: CALL, other: "",
};

/** The words that a person can put in their own text. The planner replaces them for each person. */
export const FILL_INS = ["first name", "company", "title", "my name"] as const;

export const CHANNEL: Record<Channel, string> = { email: "Email", linkedin_invite: "LinkedIn invitation", linkedin: "LinkedIn message", linkedin_post: "LinkedIn post", phone: "Phone call", other: "Other" };

/** The date is planned, but nobody has written the text. */
export const isUnwritten = (m: Pick<Message, "status" | "body">) => m.status === "draft" && m.body === "";

/** "Other" says nothing, so a task has its own words as its name. */
export const nameOf = (t: Pick<Message | Touch, "channel" | "purpose">) => (t.channel === "other" ? t.purpose : CHANNEL[t.channel]);
