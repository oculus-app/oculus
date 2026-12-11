---
name: oculus-lectures
description: Finds and reads what was said in a recorded lecture in an Oculus course library — searches every recording's transcript for the moment, reads around the hit on the student's player clock, and cites it as the recording's folder with `#t=`. Use for "what did the lecture say about X", "find where they covered Y", "quote the recording", or any question that has to be answered from a lecture rather than from a slide deck or a Canvas page.
---

# Lectures

A lecture is a **folder of files**, not a page. `oculus grep` and
`oculus search` do not reach it: they scan Canvas markdown and PDF page text,
and a recording is neither. So the shape of this work is always the same —
search the recordings for the moment, read around the hit, cite the moment.

## 1. Search every recording first

```bash
oculus lecture search "phase kickback oracle" -s MULT20015
```

```
0d7d731c  2026-09-14  MULT20015_2026_SM2  MULT20015_2026_SM2 MO L105  18:05-18:38
          -1, right, which is flipping the sign. OK. Now, technically, this is also called as a phase kickback…
          courses/MULT20015_2026_SM2/Course/Recordings/2026-09-14-mo-l105#t=1085-1118
```

It ranks half-minute passages of every transcript in the subject by the
query's words, best first: the recording's id, date, subject and title, the
passage's clock, its text, and the reference that cites it. Give it a handful
of the subject's own distinctive words rather than a sentence, and run it
again with other words when the first ranking misses — the transcripts are
automatic, so a term can be misheard. `-n` sets how many passages (8);
without `-s` it searches every subject.

A subject that gives each lecture twice (two recordings a few days apart)
returns both: cite one, not both.

The ranking always returns its best passages, even when no lecture covers
the topic. A hit is a lead, not an answer.

A hit says which recording and roughly where. Read around it before quoting
it or naming a span.

## 2. Read around the hit

```bash
oculus lecture read 0d7d731c --from 17:30 --to 19:30
```

```
[18:05] -1, right, which is flipping the sign.
[18:09] OK.
[18:11] Now, technically, this is also called as a phase kickback.
```

One line per cue. `--from` and `--to` take a clock (`24:05`, `1:02:10`) or
seconds; the id is the hit's, and any unique prefix of it works. A lecture is
around **2500 cues**, which is what `read` with neither flag prints: read the
stretch around the hit, and widen with another call rather than reading the
whole recording.

Read the transcript through `oculus lecture read`, not by opening
`transcript.vtt`: a file the app has not converted yet can be timed to the
video file rather than the lecture, and `read` corrects for that.

## 3. Cite the moment

Times from `lecture search` and `lecture read` are the clock the student's
player shows, counting from where the lecture starts — the same clock as a
chat's chapters, a message's moment and every `oculus lecture` command. Quote
that clock ("at 18:11 they say…"), and cite the moment as the recording's
folder from the library root, with `#t=` in whole seconds:

```
courses/MULT20015_2026_SM2/Course/Recordings/2026-09-14-mo-l105#t=1091-1103
```

`#t=<from>-<to>` is a stretch and `#t=<seconds>` a single moment. A search
hit's reference covers its whole passage: narrow it to the seconds that carry
the point (18:11 is 1091) once you have read them.

## 4. Show the stretch when the student wants it shown

In the Oculus chat, a stretch written as a picture in a paragraph of its own
plays in the reply. The student decides when: the `Show me:` line before
their message, or a message that asks to see it. The chat instructions give
the form and the rule, under "Showing a slide or a lecture clip":

```markdown
![Phase kickback, in the lecturer's words](courses/MULT20015_2026_SM2/Course/Recordings/2026-09-14-mo-l105#t=1085-1118)
```

Choose the stretch from what you read, not from the hit: start where the
explanation starts and end where it ends. A hit's own range is half a
minute cut by the clock, and often starts mid-sentence.

## Finding a recording by date or title

When the student names a lecture rather than a topic ("Tuesday's lecture",
"the week 5 recording"), list them:

```bash
oculus list -l MULT20015
```

One row per recording: its id, date, length and title, and under it the
recording's folder from the library root:

```
  2d2a4a23 2026-09-08    52m  video transcript       MULT20015_2026_SM2 MO L105
           courses/MULT20015_2026_SM2/Course/Recordings/2026-09-08-mo-l105/
```

The folder is `<YYYY-MM-DD>-<slug>`, the date the lecture was given and its
title, so the date is what tells two recordings of the same timetable slot
apart. A recording with no folder line has nothing on disk yet. `--json`
gives the same as `folder`. If the subject is not known yet, `oculus list -l`
with no code lists them all.

## Where the slides change: `outline.md`

A lecture that has been chaptered has an `outline.md` in its folder (from the
chat's working directory, the folder is `../../` and that path): the
transcript and the slide changes merged, in play order. Every line is
`second  timestamp  text`, with slide changes marked inline:

```
      1  00:00:01  Good morning.
    723  00:12:03  --- slide change · score 42.1 · pause ---
    725  00:12:05  An equal superposition.
```

It is the file to open when the question is about where a topic or a slide
begins, because "the picture changed here" and "the subject turned here" land
on adjacent lines. Find the span, then read it:

```bash
grep -n "slide change" ../../courses/MULT20015_2026_SM2/Course/Recordings/2026-09-08-mo-l105/outline.md
sed -n '390,450p' ../../courses/MULT20015_2026_SM2/Course/Recordings/2026-09-08-mo-l105/outline.md
```

`grep -n` puts the file's **line number** first, before the outline's own
first column, which is **seconds** into the recording; `sed -n` takes line
numbers. Where the chat sandbox restricts shell reads, use the native `grep`
and `read` tools with an offset instead.

`outline.md` counts from the start of the recording's file, which often opens
on the university's copyright intro (about 14 s), so its clocks can run ahead
of the player's. Never cite the outline's times: find the span there, then
`oculus lecture read` that stretch and cite its clock.

## What not to run to answer a question

`oculus lecture chapters` and `oculus lecture end` **generate** things — they
drive a model, cost quota (chapters take minutes to an hour), and leave an
existing result alone unless given `--force`. They are not lookups. For a
generation request, use the LectureChapters or LectureEnd workflow in
`oculus-plan`. Never generate them to find out what was said.

`oculus lecture candidates` is free and writes nothing, but it returns
boundary moments with no words attached — `outline.md` already has those
markers in place, so it is rarely the better door.
