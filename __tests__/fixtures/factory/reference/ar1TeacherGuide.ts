/**
 * AR1 SAMPLE TEACHER GUIDE in the shape of AssembledTeacherGuide (teacher-guide/2.0.0, lib/content-factory/v2/teacherGuide.ts):
 * preface, five timed phases (5/10/10/10/10 per order v11) and appendix. Plain made-up text for the completeness checks;
 * its quantities never repeat a sample question's. FIXTURE: not teaching content, not reviewed, never delivered.
 */
const OBJ = "moe-math-g4-s1-p3-number-theory-and-fraction-obj4";
export const AR1_REVERSAL = "g4-fractions-numerator-denominator-reversal";
const say = (text: string) => ({ kind: "SAY" as const, text });
const doT = (text: string) => ({ kind: "TEACHER_DO" as const, text });
const learners = (text: string, minutes: number, successLooksLike: string) => ({ kind: "LEARNERS_DO" as const, text, minutes, successLooksLike });
type Window = "IN_LESSON" | "END_OF_LESSON" | "NEXT_SCHOOL_DAY" | "DELAYED";
const task = (id: string, window: Window, deliveryWindow: string, scoring: string, reference: [string, string] | null, scheduledMinutes: number | null, advisoryDuration: string | null, instructions: string, accommodation: string) => ({
  taskResourceId: `g4-frac-obj4-${id}`, window, deliveryWindow, scoring, protectedReference: reference ? { kind: reference[0], resourceId: `g4-frac-obj4-${reference[1]}` } : null,
  scheduledMinutes, advisoryDuration, instructions, accommodations: [accommodation] });

export function ar1ReferenceTeacherGuide(planDigest = "0".repeat(64), lessonPin = { id: "g4-frac-obj4-lesson", version: "1.0.0", contentHash: "0".repeat(64) }) {
  const pin = { planDigest, lessonPin };
  return {
    kind: "TEACHER_GUIDE" as const, contractVersion: "teacher-guide/2.0.0" as const, resourceId: "g4-frac-obj4-teacher-guide", planDigest, lessonPin, totalMinutes: 45,
    preface: {
      objectives: [{ objectiveId: OBJ, explanation: "Name a fraction of a set as selected over total, and find a fraction of a number with equal groups." }],
      priorKnowledge: ["Learners can count to 30.", "Learners can make equal groups with objects."],
      materials: [
        { item: "tokens", quantity: "12 for each pair", use: "Building the sets and the equal groups.", offlineSubstitute: "paper squares or pebbles" },
        { item: "board and chalk", quantity: "one set", use: "Showing the fractions to the class.", offlineSubstitute: "a large paper sheet and a pen" },
        { item: "classwork sheet", quantity: "1 for each learner", use: "The written work in phase 4.", offlineSubstitute: "the questions copied onto the board" },
      ],
      substitutions: ["Learners may draw dots when there are no tokens."],
      preparation: ["Put 12 tokens in a bag for each pair.", "Copy the two sentence starters onto the board.", "Print the classwork and the quiz, and keep the quiz covered until phase 5."],
      printables: [
        { printableId: "ar1-classwork-sheet", title: "Classwork sheet", purpose: "The five written questions of phase 4.", content: "Printed from resource g4-frac-obj4-classwork at its assembled version; this guide does not repeat the questions." },
        { printableId: "ar1-sentence-frames", title: "Sentence starters", purpose: "Language support for explanations.", content: "The denominator is the total, ___. The numerator is the number selected, ___. I made ___ equal groups because ___." },
      ],
    },
    phases: [
      {
        sectionId: "retrieval-and-misconception-check", ...pin, minutes: 5, purpose: "Check equal sharing and look for swapped fractions.", objectiveIds: [OBJ],
        script: [
          say("Take 10 tokens and split them into 2 piles of the same size."),
          learners("Pairs split 10 tokens into 2 piles.", 2, "Each pile has 5 tokens."),
          doT("Look at each pair's piles and pick two pairs to show the class."),
          say("Here are 5 tokens with 3 marked. Write the marked fraction and show me."),
        ],
        demonstrations: [],
        questions: [{ ask: "There are 5 tokens and 3 are marked. What fraction is marked?", acceptableResponses: ["3/5"], likelyError: "5/3", correction: "Count every token: 5 is the denominator. Count the marked ones: 3 is the numerator. That is 3/5." }],
        errors: [{ errorId: "retrieval-reversal", misconceptionId: AR1_REVERSAL, likelyResponse: "5/3", trigger: "A learner writes the total first.",
          correction: "Ask for the total and write it below the line, then ask for the marked number and write it above.", recheck: { ask: "There are 4 tokens and 1 is marked. What fraction is marked?", expectedResponse: "1/4" } }],
        checkForUnderstanding: { how: "Look for 3/5 on every answer and note any 5/3.", successLooksLike: "Most answers show 3/5." },
        transitions: [{ what: "Return the tokens to the bags.", minutes: 1 }],
      },
      {
        sectionId: "explicit-teaching", ...pin, minutes: 10, purpose: "Show both methods with tokens and name both numbers each time.", objectiveIds: [OBJ],
        script: [
          say("We will name a fraction of a set, then find a fraction of a number."),
          { ...doT("Set out 9 tokens and mark 2 of them."), demonstrationRef: "demo-d1" },
          { ...say("The total is 9, so the denominator is 9. The number selected is 2, so the numerator is 2. The marked fraction is 2/9."), demonstrationRef: "demo-d1" },
          doT("Write 2/9 and label the numbers 'selected' and 'total'."),
          say("Next, find 3/4 of 8 tokens. The denominator is 4, so I need 4 equal groups."),
          { ...doT("Make 4 equal groups of 2 from 8 tokens and circle 3 groups."), demonstrationRef: "demo-d2" },
          say("Each group has 2. The numerator is 3, so I take 3 groups. 3 × 2 = 6. So 3/4 of 8 is 6."),
          learners("Learners copy both examples and one sentence starter.", 3, "Both examples are copied with 2/9 and 6."),
        ],
        demonstrations: [
          { exampleId: "demo-d1", methodId: "D1", picture: { description: "A row of 9 tokens with 2 marked.", total: 9, selected: 2, groups: null, takeGroups: null },
            materials: ["tokens"], steps: ["Count every token: 9.", "Count the marked tokens: 2.", "Write selected over total."],
            learnersShouldNotice: "The denominator counts every token; the numerator counts the marked ones.",
            verifiedSolution: { working: "2 selected out of 9 in total is 2/9.", result: "2/9" } },
          { exampleId: "demo-d2", methodId: "D2", picture: { description: "8 tokens in 4 equal groups of 2, with 3 groups circled.", total: 8, selected: null, groups: 4, takeGroups: 3 }, materials: ["tokens", "board and chalk"], steps: ["Make 4 equal groups: 8 ÷ 4 = 2 in each group.", "Take 3 groups.", "Multiply to count the tokens: 3 × 2 = 6."],
            learnersShouldNotice: "Every group has the same number of tokens.",
            verifiedSolution: { working: "8 ÷ 4 = 2 in each group; 3 × 2 = 6.", result: "6" },
            modelExplanation: "I made 4 equal groups because the denominator is 4, and I took 3 groups because the numerator is 3." },
        ],
        questions: [{ ask: "What does the 9 in 2/9 count?", acceptableResponses: ["the total", "every token"], likelyError: "the marked tokens", correction: "The 9 counts every token in the set. The 2 counts the marked ones." }],
        errors: [{ errorId: "explicit-groups-unequal", misconceptionId: null, likelyResponse: "groups of 3, 3, 1 and 1", trigger: "A learner makes groups of different sizes.",
          correction: "Have the learner count each group and move tokens until every group matches.", recheck: { ask: "How many tokens are in each group now?", expectedResponse: "2" } }],
        checkForUnderstanding: { how: "Have three learners explain the groups in 3/4 of 8.", successLooksLike: "They name 4 equal groups and 3 groups taken." },
        transitions: [{ what: "Give each pair its bag of 12 tokens.", minutes: 1 }],
      },
      {
        sectionId: "guided-practice", ...pin, minutes: 10, purpose: "Pairs try both methods and mistakes are corrected at once.", objectiveIds: [OBJ],
        script: [
          say("Set out 8 tokens and mark 5 of them. Write the marked fraction."),
          learners("Pairs build the set and write the fraction.", 3, "Answers show 5/8."),
          say("Next, find 1/2 of 12 tokens. Make the equal groups first."),
          learners("Pairs make 2 equal groups and take 1 group.", 3, "Pairs show 2 groups of 6 and say 6."),
          doT("Visit each pair. Use a correction below when one is needed, then ask its recheck question."),
          say("Tell your partner how you chose the number of groups."),
        ],
        demonstrations: [],
        questions: [
          { methodId: "D1", ask: "There are 8 tokens and 5 are marked. What fraction is marked?", acceptableResponses: ["5/8"], likelyError: "8/5", correction: "Count every token for the denominator, then only the marked ones for the numerator." },
          { methodId: "D2", ask: "What is 1/2 of 12 tokens?", acceptableResponses: ["6"], likelyError: "2", correction: "2 is how many groups there are. Count the tokens in one group." },
        ],
        errors: [
          { errorId: "guided-reversal", misconceptionId: AR1_REVERSAL, likelyResponse: "8/5", trigger: "A pair writes the total above the line.",
            correction: "Say '5 out of 8' together and write the 'out of' number below the line.", recheck: { ask: "There are 10 tokens and 3 are marked. What fraction is marked?", expectedResponse: "3/10" } },
          { errorId: "guided-unequal-groups", misconceptionId: null, likelyResponse: "groups of 7 and 5", trigger: "A pair makes two groups that do not match.",
            correction: "Put the tokens down one at a time, one for each group in turn.", recheck: { ask: "Share 10 tokens into 2 groups. How many are in each?", expectedResponse: "5" } },
        ],
        checkForUnderstanding: { how: "Ask every pair one recheck question.", successLooksLike: "Every pair gives the expected answer." },
        transitions: [{ what: "Collect the tokens and give out the classwork sheet.", minutes: 1 }],
      },
      {
        sectionId: "independent-classwork", ...pin, minutes: 10, purpose: "Learners do the classwork alone while the teacher observes.", objectiveIds: [OBJ],
        script: [
          doT("Cover the board, then give out the classwork sheet."),
          say("Work alone. Read each question carefully and raise your hand if a word is new."),
          learners("Learners answer the five questions alone.", 8, "Every question has been tried."),
          doT("Walk round the room. Explain the words of a question only."),
        ],
        demonstrations: [],
        questions: [{ ask: "Do you know what the question wants you to write?", acceptableResponses: ["yes"], likelyError: "no", correction: "Read the question aloud once more without helping with the answer." }],
        errors: [],
        checkForUnderstanding: { how: "Note who has finished; the rest continue the next day.", successLooksLike: "Most learners try every question." },
        transitions: [{ what: "Collect the sheets row by row.", minutes: 1 }],
      },
      {
        sectionId: "quiz-part-a", ...pin, minutes: 10, purpose: "Learners do quiz part A alone; the teacher closes the lesson.", objectiveIds: [OBJ],
        script: [
          say("Turn over the quiz and work quietly on your own. You have 7 minutes."),
          learners("Learners answer the five quiz questions alone.", 7, "Every quiz question has been tried."),
          doT("Collect the quizzes and mark them later."),
        ],
        demonstrations: [],
        questions: [{ ask: "Have you tried every question?", acceptableResponses: ["yes"], likelyError: "no", correction: "Ask the learner to look through the sheet once more." }],
        errors: [],
        checkForUnderstanding: { how: "Count the quizzes handed in.", successLooksLike: "There is one quiz for each learner." },
        transitions: [{ what: "Collect the quizzes row by row.", minutes: 1 }],
        closure: { summary: "The denominator is the total or the number of equal groups. The numerator is the number selected or the groups taken.",
          assignment: "Homework: three questions, brought to the next mathematics lesson.", nextDayReminder: "The next day starts with the follow-up questions." },
      },
    ],
    appendix: {
      administration: [
        task("classwork", "IN_LESSON", "CORE_45", "KEYED", ["PROTECTED_SPEC", "classwork"], 10, null, "Give out in phase 4 for work alone.", "Questions may be read aloud."),
        task("quiz", "END_OF_LESSON", "CORE_45", "KEYED", ["ANSWER_KEY", "answer-key"], 10, null, "Give in phase 5 for work alone.", "Allow up to 50% more time or large print."),
        task("quiz-followup", "NEXT_SCHOOL_DAY", "FOLLOW_UP_15", "ANALYTIC_RUBRIC", ["RUBRIC", "rubric"], 8, null, "Give first in the shared 15-minute window, before new teaching.", "The teacher may write down a spoken answer."),
        task("homework", "NEXT_SCHOOL_DAY", "HOMEWORK", "KEYED", ["PROTECTED_SPEC", "homework"], null, "about 10-15 minutes", "Set at the close and collect at the next mathematics lesson. Missing homework has no penalty and no effect on mastery.", "Drawings may replace objects."),
        task("retention", "DELAYED", "DELAYED_7D", "KEYED", ["PROTECTED_SPEC", "retention"], null, "about 10 minutes", "Give at least seven days after a qualifying quiz part A attempt, with no reteaching first.", "Questions may be read aloud."),
        task("transfer", "NEXT_SCHOOL_DAY", "FOLLOW_UP_15", "ANALYTIC_RUBRIC", ["PROTECTED_SPEC", "transfer"], 7, null, "Give second in the shared 15-minute window.", "Learners may model the question with tokens."),
        task("extension", "END_OF_LESSON", "ENRICHMENT_OPTIONAL", "NOT_SCORED", null, null, "optional", "Offer to learners who finish early.", "No learner has to do it."),
      ],
      marking: ["Mark each task with its own protected specification, the quiz with the answer key and the follow-up with the rubric.", "Follow the Assessment V2 policy; write marks on paper when there is no connection."],
      differentiation: {
        support: ["Start with a set of 4 tokens and ask for the total before each question."],
        language: ["Give out the sentence starters and accept answers in Liberian English."],
        stretch: ["Learners write their own question with 20 tokens and swap it with a partner."],
      },
      accessibility: [{ need: "low vision", adaptation: "Large print and tokens to handle." }, { need: "hearing", adaptation: "Every spoken instruction is also written on the board." }],
      intervention: [
        { misconceptionId: AR1_REVERSAL, trigger: "A learner swaps the numerator and denominator in two or more answers.", action: "After the follow-up tasks are collected, never before learners attempt them, reteach in a small group with tokens.", recheck: { ask: "There are 9 tokens and 5 are marked. What fraction is marked?", expectedResponse: "5/9" } },
        { misconceptionId: null, trigger: "A learner makes groups that do not match.", action: "After the follow-up tasks are collected, practise sharing tokens one at a time.", recheck: { ask: "Share 12 tokens into 3 groups. How many are in each?", expectedResponse: "4" } },
      ],
      offlineSteps: ["The whole lesson works on paper with tokens and a board."],
      followUp: ["The next school day starts with the 15-minute follow-up window.", "Collect homework at the next mathematics lesson.", "Give the retention questions at least seven days after the quiz."],
    },
    sectionReceipts: [], assemblyDigest: "0".repeat(64),
  };
}
