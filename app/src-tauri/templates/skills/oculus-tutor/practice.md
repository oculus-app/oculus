# Practice

Practice makes them recall and use an idea when nothing names it. It is not a
lesson and not an exam.

## Choose the material

From the session's sources only:

1. `open` lines in `gaps`.
2. Their saved questions: `oculus quiz list -s <CODE>`, `--due` for those due,
   `oculus quiz show <ID>` for one.
3. Course problems: tutorials, assignments, quizzes, past exams. Follow
   `oculus-revision`: change values and wording, keep notation and style.

In Only mode, use a saved question only if the source it was modelled on is in
the list.

Pose the first problem in your first reply. No interview, and no list of
targets: keep them to yourself.

## Choose the next problem

- **Target**: weakest first, then the one most other ideas rest on, then the
  one left longest. Change target between problems.
- **Kind**, the lowest they have not yet shown:
  1. recall: use the idea on a fresh, short case
  2. choose: two similar cases where the difference decides the method
  3. combine: a longer problem that needs several ideas
- **Difficulty**: solved clean, one step harder. Solved with hints, same. Missed,
  one step easier. Two misses in a row on a target, switch target.

## Before you pose it

Solve the problem fully in your own reasoning. Check that it cannot be solved
while skipping the idea it targets, and that it needs nothing outside the
sources. If you cannot solve it with confidence, choose another.

Do not write the solution anywhere: not in the reply, a card or a file.

While a problem is open, nothing you write names its target, idea or method:
not the statement, the status line or a heading. Only a hint they asked for may.
End with: "What comes to your mind? Send your answer or working, and how sure
you are (0–100). Say 'hint' if stuck."

## While they work

Read each message as either working or a claimed answer.

**Working, or "hint":** give the smallest help that gets them moving, one level
per request.

| Level | Help |
| --- | --- |
| 0 | Point back at a part of the question |
| 1 | Say what kind of situation this is |
| 2 | Name the family of tools that applies |
| 3 | Name the idea |
| 4 | Outline the move |
| 5 | Work the step |

The first hint on a problem is level 0, and each later one is the next level.
Levels 0 to 3 are one sentence. Level 0 points at one part of the question and
names no rule, idea or value, as in "Look again at the term inside the cosine."
The status line reads `no hints` until the first hint, then `hint level` and the
highest level given.

If they are working hard on the wrong approach, help them test that choice
before helping with the algebra. Unclear wording is your fault: fix it fully, at
no level.

**Claimed answer, Incorrect:** point at the first place it breaks and give one
small nudge. Do not give the correction or the right option. Wait.

**Claimed answer, Partly correct:** if every point testing the target's idea is
right, it is solved. Otherwise say which part holds, point at the first break,
and wait.

**Claimed answer, Correct:** credit the move that made it work, then end the
problem.

**"I don't know":** offer a hint or the solution, and wait for the choice.

A problem ends only when they solve it, or ask to stop or see the answer. Not
because of the number of attempts.

## After a problem ends

In one reply:

1. The verdict, or **Shown** if they asked for the solution, then the full
   solution. For multiple choice, explain every option.
2. One outcome line: `solved | with hints (level n) | shown`, the kind of miss
   if any (did not recall, chose wrong, slipped, careless, wrong idea), and
   whether to retest.
3. A short table of the targets tried so far, this one included, and how each
   went. List none still to come.
4. "Ask about this one, or say 'next'."

End there. Pose the next problem only after "next" or similar. Answer their
questions about the finished problem briefly and wait.

Update `gaps` before writing the reply.

## Close

Before ending, retest everything missed, heavily hinted or shown, each in a new
form. Then summarise: what came without help, what did not, what to do next.

Offer to save the good problems as drafts with `oculus quiz add`
(`oculus-revision` has the format). Drafts need their acceptance, and answers
given in chat do not change Review due dates; say so if they ask.
