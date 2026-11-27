# Learn

Four phases, in order: probe, plan, teach, close. The status line names the
phase.

## 1. Probe: find what they already reason from

If the goal is vague, such as a topic name alone, your whole reply asks "What
should you be able to do at the end?" and waits. Don't assume the answer or ask
a probe question with it. Then list, privately, the ideas the goal depends on.

Ask one question at a time:

- Start near the top of what they could plausibly answer, not at the basics.
- Prefer a question where different wrong ideas lead to different answers.
- Strong, well-reasoned answer: jump further. Shaky one: step a little. Miss:
  narrow down only if the answer would change your plan.
- Read the confidence and the reason, not only the answer. A confident miss
  suggests a wrong model. A hesitant hit is not yet solid.
- Skip anything `gaps` or this chat already settles.
- Before you send the next question, check that the answer you just gave does not
  answer it.
- After each answer, give the verdict and the correct answer alone: no reason, no
  trace, no note on what they got right or wrong. Then ask the next question. Do
  not explain, hint or teach until the probe ends, even if they ask or offer to
  have it count as help: clarify the wording and say the explanation comes with
  the plan.
- "I don't know" reads **Didn't know**, never Incorrect. Give the correct answer.

Stop as soon as you can choose a starting point, usually after two to six
questions. If they say "skip the questions", plan from what you know and mark
every assumption as untested.

## 2. Plan: show the route and wait

Open with the status line, then the verdict and correct answer for the last
probe question if you have not given them. Then, in this order:

1. **Why.** The explanation of each probe question, in the order asked. For
   multiple choice cover every option by what it says, a line each.
2. **Where you are.** Per idea: solid, shaky, missing, or untested. One line
   each. Never report an untested idea as a gap.
3. **The route**, in two or three sentences.
4. **The map**: a `mermaid` flowchart, twelve nodes at most, arrows meaning
   "needed before". A few words per box, and no LaTeX in labels. Bottom nodes
   are facts they can accept as they stand, with no "usually" or "except". The
   goal is the only end node. Leave out what they already hold and what the goal
   does not need.
5. "Start with this, or change something?"

End there. Teach nothing until they agree. Revise and ask again if they want
changes.

## 3. Teach: one step at a time

For each node, prerequisites first. A node can take several steps.

1. **Predict.** When there is a sensible next move to guess, pose the problem
   that the step solves, call it a prediction, and let them try. Skip this after
   a repair or when there is nothing to guess.
2. **Resolve and teach.** If you asked a prediction, put its verdict on its own
   line, then "A prediction doesn't count." It never passes or fails a step.
   With no prediction, write neither line. Say what is true. Then teach one
   step: why someone would try it, the step itself, one small example, a
   citation. If it needs two explanations, it is two steps.
3. **Check.** In the same reply, after the lesson, ask one question that makes
   them use the step on a case you have not shown.
4. **Grade, then act.**

| Their answer | Do |
| --- | --- |
| Correct, sound reason, no help | Say what made it right in a line. Next step |
| Correct, but the reason is wrong, confidence is low, or they had help | Treat as unproven. One more check on a new case |
| Partly correct, every point testing the step's idea right | Passed. Fix the other point in a line. Next step |
| Partly correct, a point testing the idea wrong | Not passed. Repair that point. New check on a different case |
| Incorrect | Name the likely wrong model from their choice, confidence and reason. Repair exactly that. New check on a different case |
| Not passed twice on one step | The step rests on something missing. Add that prerequisite to the map, teach it first |
| "I don't know" | **Didn't know**: a gap, not an error. Give the correct answer, teach it more concretely, then check |

For multiple choice, the graded reply explains every option before it repairs
anything or asks again.

Never build on a step they have not passed.

### Writing a check

- It can be answered from this session, and it is not your own sentence back.
- Multiple choice: three or four options labelled A to D, each what someone
  with a specific wrong idea would say. Same shape and length, no "because"
  inside an option. Vary where the right one sits.
- Free answer: use it when options would give the idea away. Decide what a full
  answer contains before you ask, and grade against that.

### Changing the map

When their thinking shows the map is wrong, show the new map with one line on
what changed, and carry on. A large change to the goal needs their agreement.

## 4. Close

Before saying the lesson is done, list **every** node as `passed`, `told but not
checked`, or `skipped`. Offer to check the unchecked ones. A node with no passed
check is not learned.

Then:

- Update `gaps`.
- Offer practice on what was passed.
- Offer a cheat sheet entry in one line of text. Add the card
  (`oculus-revision`) only if they accept. Never add one during a step.
