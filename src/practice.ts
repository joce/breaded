import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { defaults, evaluate, Project } from "./lesson.js";

const Index = Schema.Literals([0, 1, 2]);
const View = Project.fields.view;
export const Practice = Schema.Struct({
  step: Index, answer: Schema.NullOr(Index), view: View, guide: Schema.Boolean,
});
export type Practice = typeof Practice.Type;
export const Action = UiSchema.TaggedEnum({
  Choose: { index: Index }, Retry: {}, Next: {}, Exit: {}, View: { view: View }, Guide: {},
});

export function startPractice(view: Project["view"]): Practice {
  return { step: 0, answer: null, view, guide: false };
}

export function updatePractice(state: Practice, action: typeof Action.Type): Practice | null {
  switch (action._tag) {
    case "Exit": return null;
    case "View": return { ...state, view: action.view };
    case "Guide": return { ...state, guide: !state.guide };
    case "Choose": return state.answer === null ? { ...state, answer: action.index } : state;
    case "Retry": return { ...state, answer: null };
    case "Next":
      if (state.answer === null) return state;
      return state.step === 2 ? null : { ...state, answer: null, step: state.step === 0 ? 1 : 2 };
  }
}

const exercises = [
  {
    title: "Resistance", change: { ohms: 660 },
    question: "If R1 doubles from 330 Ω to 660 Ω, how much current will flow?",
    options: ["Twice as much", "Half as much", "The same current"], correct: 1,
    explanation: "Current measures how much charge passes a point each second. The supply provides 5 V and the LED drops 2 V, leaving 3 V across R1. Doubling R1 halves the current.",
  },
  {
    title: "Open switch", change: { closed: false },
    question: "If you open S1, what voltage will the meter show across D1?",
    options: ["0 V", "5 V", "Floating"], correct: 2,
    explanation: "Opening S1 stops the current. With no current, the voltage drop across R1 is 0 V even though both ends float. D1 has one end at 0 V and the other floating, so this model can’t give a voltage across D1.",
  },
  {
    title: "Polarity", change: { reversed: true },
    question: "If you turn D1 around, what current and LED voltage will you measure?",
    options: ["No current, −5 V", "9.09 mA, 2 V", "No current, 0 V"], correct: 0,
    explanation: "The reversed LED blocks current. R1 then drops 0 V. The anode is at 0 V and the cathode at 5 V, so anode minus cathode is −5 V. This model omits reverse breakdown.",
  },
] as const;

/** Each trial starts from a fresh copy. The learner's project stays outside this state. */
export function practiceReading({ step, answer, view }: Practice) {
  const { title, change, question, options, correct, explanation } = exercises[step];
  const reading = evaluate({ ...defaults, view, ...(answer === null ? {} : change) });
  return { title, question, options, reading, outcome: answer === null ? null : options[correct],
    correct: answer === null ? null : answer === correct, explanation: answer === null ? null : explanation };
}
