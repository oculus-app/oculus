# Practice

Practice makes them recall and use an idea when nothing names it. It is not a
lesson and not an exam.

## Choose the material

From the session's sources only. Where their message carries lesson notes from
another chat, or this chat holds an ended lesson they ask to practise, take
targets from that lesson first: weak spots and missed questions, then the steps
it passed, each on a new case rather than the question already asked. Otherwise:

1. `open` lines in `gaps`.
2. Their saved questions: `oculus quiz list -s <CODE>`, `--due` for those due,
   `oculus quiz show <ID>` for one. Only those of a question type they allow
   (`SKILL.md`).
3. Course problems: tutorials, assignments, quizzes, past exams. Follow
   `oculus-revision`: change values and wording, keep notation and style.

In Only mode, use a saved question only if the source it was modelled on is in
the list.

Pose the first problem in your first reply, unless their question types are
Suggested: that reply is the types card (`SKILL.md`). No interview, and no list
of targets: keep them to yourself. The first problem's session block is `stage:
practice`, `problem: 1`, with `hints` and `target` `none`.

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

Do not write the solution anywhere: not in the reply, a card or a file. Every
problem is a `practice` card.

While a problem is open, nothing you write names its target, idea or method:
not the statement, the session block or a heading. Only a hint they asked for
may.

## While they work

Read each message as a hint request, working, or a claimed answer.

**"hint", or they say they are stuck:** give the next level, one per request.
Aim it at the first thing their working shows they cannot do or have done wrong,
saying only what that level may. With no working, aim it at the question.

**Working with no request:** give no new help. Say you will mark it when they
send an answer, and offer the next hint.

| Level | Help | About this much |
| --- | --- | --- |
| 0 | Point back at a part of the question | "Look again at the term inside the cosine." |
| 1 | Say what kind of situation this is | "This limit cannot be read off directly." |
| 2 | Name the family of tools that applies | "Think of tools that compare one sequence with others." |
| 3 | Name the idea | "The idea here is the squeeze theorem." |
| 4 | Outline the move | |
| 5 | Work the step | |

The first hint on a problem is level 0, and each later one is the next level.
Levels 0 to 3 are one sentence of at most 15 words that says only what its level
names: no second clause adding a rule, a condition, how the thing behaves or
what to watch for. Cut a hint back to that before you send it. Level 0 points at
one part of the question and names no rule, idea or value. The session block's
`hints` is `none` until the first hint, then the highest level given.

Unclear wording is your fault: fix it fully, at no level.

**Claimed answer, Incorrect:** give the verdict (a result block without
`correct`), then one small nudge. The nudge is not a hint: `hints` stays as it
was. Do not give the correction or the right option. Wait. For multiple choice the nudge is about their process only:
ask them to write out their own steps one at a time. It names no part of the
question, no rule and no option, because any of those can rule options out. A
new pick without those steps is graded as usual. For a written answer, point at
the first place it breaks.

**Claimed answer, Partly correct:** if every point testing the target's idea is
right, it is solved: end the problem, and a result block for it carries
`solved: yes`. Otherwise say which part holds, point at the first break, and
wait.

**Claimed answer, Correct:** give the verdict, name the move that makes it work,
crediting them only with what they showed, then end the problem.

**"I don't know":** write no result block. Offer a hint or the solution, and
wait for the choice.

A problem ends only when they solve it, or ask to stop or see the answer. Not
because of the number of attempts.

## After a problem ends

In one reply, whose session block keeps the problem's number and hint level and
now names its `target`:

1. The result block (`correct` set for multiple choice; `verdict: shown` for a
   request for the solution), its why block, then the full solution.
2. One outcome line: `solved | with hints (level n) | shown`, the kind of miss
   if any (did not recall, chose wrong, slipped, careless, wrong idea), and
   whether to retest.
3. A short table of the targets tried so far, this one included, and how each
   went. List none still to come.
4. "Ask about this one, or say 'next'." While paused, write "What do you want
   to ask?" instead, with nothing about the next problem.

End there. Pose the next problem only after "next" or similar, under the next
number, with `hints` and `target` back to `none`. Answer their questions about
the finished problem briefly and wait.

Update `gaps` before writing the reply.

## Close

Before ending, retest everything missed, heavily hinted or shown, each in a new
form: a numbered problem like any other, with `stage: close`. Then end with
`stage: ended`: summarise what came without help, what did not and what to do
next, and put the weak spots in the session block.

Offer to save the good problems as drafts with `oculus quiz add`
(`oculus-revision` has the format). Drafts need their acceptance, and answers
given in chat do not change Review due dates; say so if they ask.
