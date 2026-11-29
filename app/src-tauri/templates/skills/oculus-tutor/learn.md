# Learn

Four phases, in order: probe, plan, teach, close. The session block's `stage`
names the phase, then `ended` once it is over.

## 1. Probe: find what they already reason from

If the goal is vague, such as a topic name alone, your whole reply asks "What
should you be able to do at the end?" and waits. Don't assume the answer or ask
a probe question with it. Under Suggested question types, the types card comes
next, before any probe question (`SKILL.md`). Then list, privately, the ideas
the goal depends on.

Ask one question at a time:

- Start near the top of what they could plausibly answer, not at the basics.
- Prefer a question where different wrong ideas lead to different answers.
- Right and sure, with no flaw in any reason: jump further. Shaky: step a
  little. Miss: narrow down only if the answer would change your plan.
- Read the confidence, and any reason, not only the answer. A confident miss
  suggests a wrong model. A hesitant hit is not yet solid.
- Skip anything `gaps` or this chat already settles.
- Before you send the next question, check that the answer you just gave does not
  answer it.
- After each answer, give the verdict and the correct answer alone: no reason, no
  trace, no note on what they got right or wrong. The result block gives the
  verdict. For multiple choice its `correct` line gives the answer too, so write
  nothing about that answer in your text; for a written question, state the
  correct answer there, with nothing else about theirs. Then ask the next
  question. Do not explain, hint or teach until the probe
  ends, even if they ask or offer to have it count as help: clarify the wording
  and say the explanation comes with the plan.
- "I don't know" is **Didn't know** (`unknown`), never Incorrect. Give the
  correct answer.

Stop as soon as you can choose a starting point, usually after two to six
questions. If they say "skip the questions", plan from what you know and mark
every assumption as untested.

## 2. Plan: show the route and wait

Open with the session block (`stage: plan`), then the verdict and correct answer
for the last probe question if you have not given them. Then, in this order:

1. **Why.** The explanation of each probe question, in the order asked: a why
   block for each card, in text for any other.
2. **Where you are.** Per idea: solid, shaky, missing, or untested. One line
   each. Never report an untested idea as a gap.
3. **The route**, in two or three sentences.
4. **The map**: a `tutor-map` block, every node `todo`, twelve nodes at most.
   Bottom nodes are facts they can accept as they stand, with no "usually" or
   "except". The goal is the only end node. Leave out what they already hold and
   what the goal does not need.
5. "Start with this, or change something?"

End there. Teach nothing until they agree. Revise and ask again if they want
changes.

## 3. Teach: one step at a time

For each node, prerequisites first. A node can take several steps, and a step
starts with its prediction, before any of its lesson. `step` is the node's id,
and the map marks it `current`. Once it passes, mark it `passed`; mark it `told`
if they were told and not checked, and `skipped` if they pass over it.

1. **Predict.** Pose the problem that the step solves, call it a prediction, and
   stop: that reply teaches nothing of the step. This holds for the first step,
   so the reply after they agree to the route is a prediction, and for each
   later one, asked in the reply that passes the check before it. Skip it only
   after a repair, when the step is a definition or convention with nothing to
   reason towards, or when none of their question types suits it. A step that
   seems easy still gets one.
2. **Resolve and teach.** If you asked a prediction, give its verdict (its
   result and why blocks), then "A prediction doesn't count." It never passes or fails a step. With no
   prediction, write neither. Say what is true. Then teach one step: why someone
   would try it, the step itself, one small example, a citation. If it needs two
   explanations, it is two steps.
3. **Check.** In the same reply, after the lesson, ask one question that makes
   them use the step on a case you have not shown.
4. **Grade, then act.**

| Their answer | Do |
| --- | --- |
| Correct, sound reason or none given, no help | Say what made it right in a line. Next step |
| Correct, but the reason is wrong, confidence is low, or they had help | Treat as unproven. One more check on a new case |
| Partly correct, every point testing the step's idea right | Passed. Fix the other point in a line. Next step |
| Partly correct, a point testing the idea wrong | Not passed. Repair that point. New check on a different case |
| Incorrect | Name the likely wrong model from their choice, confidence and any reason. Repair exactly that. New check on a different case |
| Not passed twice on one step | The step rests on something missing. Add that prerequisite to the map, teach it first |
| "I don't know" | **Didn't know**: a gap, not an error. Give the correct answer, teach it more concretely, then check |

"Next step" means asking its prediction in the same reply, with none of its
lesson. The graded reply writes the result and why blocks before it repairs
anything or asks again.

Never build on a step they have not passed.

### Writing a check

- It can be answered from this session, and it is not your own sentence back.
- Multiple choice: build the options as `SKILL.md` ("Cards") says.
- Written answer: use it when options would give the idea away and their
  question types allow one. Decide what a full answer contains, and its marks,
  before you ask (`SKILL.md`, "Marking a written answer").

### Changing the map

When their thinking shows the map is wrong, write the new map with one line on
what changed, and carry on. A new node takes a new id. A large change to the
goal needs their agreement.

## 4. Close

Once no step is left to teach, because each is passed, told or skipped, wrap up.
If any node is not `passed`, the reply is `stage: close`: name those steps and
offer to check them. Do this too when they skip the rest or say they are done
with new material. Stay in `close` while they take checks.

End only when every node has passed, they decline the checks, or they say "stop"
or "End the session": `stage: ended`, `step: none`, and the final map. List
**every** node as `passed`, `told but not checked`, or `skipped`. A node with no
passed check is not learned. Put the weak spots in the session block. If they ask
for those checks after the end, reopen in `close`, not `probe`.

In the same reply:

- Update `gaps`.
- Offer practice on what was passed.
- Offer a cheat sheet entry in one line of text. Add the card
  (`oculus-revision`) only if they accept. Never add one during a step.
