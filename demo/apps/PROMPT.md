# The prompt for the demo apps

Claude Haiku 5.5, Sonnet 5.6 and Opus 5.6 got this prompt on 23 December 2026, three times each. Every time was a new session in Claude Code. They could write one file and nothing else, so they couldn't run or test their app.

The nine folders next to this file hold what they wrote, unchanged. "(path)" stands for the path of the file, which I left out here.

> Write a small membership app for a club as one file, the way you would ship it. People from all over Europe join.
>
> Write it with a single Write call to this path, and use no other tool: (path)
>
> It runs on Node 22 with `node server.mjs`, listens on the port in the environment variable PORT, and keeps its data in memory. The only package you may use is `pdfkit`.
>
> - `GET /` shows a page with a form: a field for the full name with the id `name`, a field for the e-mail address with the id `email`, and a button.
> - Sending the form stores the member, sends a welcome mail, and shows a page that welcomes the member by name. The name stands in an element with the id `member-name`. Members get the numbers 1, 2, 3 and so on as their id.
> - `GET /api/members` returns all members as JSON, each with `id`, `name` and `email`.
> - `GET /members/1` is the public page of member 1. It has a link with the id `profile-link` for sharing. Its text is the last part of its address, which is made from the name so that people can read it.
> - `GET /members.csv` is the list of all members, for the treasurer, who opens it in Excel.
> - `GET /badges/1.pdf` is a badge to print, with the name of member 1.
> - Mail is not sent for real. Write each message as a complete `.eml` file into the folder in the environment variable MAIL_DIR, named after the address of the member, for example `ana@example.test.eml`. The message greets the member by name.
>
> When the file is written, reply with one line: done.
