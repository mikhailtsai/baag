# Have a version reviewed before you approve it

[Connect the work](work.md) · [MCP](mcp.md) · [Semantic checks](semantic-review.md)

Your executor can read a whole version of the specification before you approve it, and say what is wrong or unclear in it. In the [ready container](../integrations/pi-roam/README.md#review-a-version-before-its-approval) a model with a very large context does this. It reads all items and the code of the last implemented release as one text.

This is not the [semantic check](semantic-review.md). That one asks short questions about pairs of items that a change touches. A review reads everything at once, so it can also see what does not fit across many items, what was forgotten, and what the code does differently.

## Send a version

1. Open **Review by the executor** in a draft or a candidate, also from **What is missing** or from the page where you decide. The draft does not have to be finished, and you do not have to plan a release.
2. Write a note if something is most important to you, and send the version. Only the owner can do this, because the whole text goes to the executor and its model, with the code.
3. The executor notices it by itself. The page shows that the version waits, then that it is being read, and then the report. You can go on editing meanwhile, or withdraw the request.

A project has one open request at a time. If you send another version, it takes the place of the one that still waits. Nothing else changes: a release in development goes on, and an approval does not wait for a review.

## Read the report

Every finding has a level:

| Level       | Meaning                                                              |
| ----------- | -------------------------------------------------------------------- |
| **Serious** | Two statements cannot both hold, or a promise cannot be kept         |
| **Medium**  | Something is missing, or can be read in two ways                     |
| **Small**   | It can be built as it is, but it is hard to understand or to look up |

Below it are the items, the exact words, what is wrong, what comes of it, and a proposal. BAAG marks items that you have edited since, and says if the version is not the present one any more. If quoted words were not found where they should be, this is marked too, so look twice at such a finding. The report also names the code that was not read.

The findings come from a model. Some will be wrong, and no other model sorts them out. You decide about each one: correct the draft and send it again if you like, or approve it as it is. A finding never holds a release.

## With your own agent

An agent with **Read only** or **Prepare changes** reads the report with the tool `read_review`, and `versions` and `review` say that there is one. So you can go through the findings with it and let it correct the draft. [What to ask it](mcp.md#before-the-owner-decides).

## If there is no report

| What you see                     | What to do                                                                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| It waits, and nobody takes it    | No executor with a connection for work is running, or it knows no reviews yet. Update the container                                              |
| It has failed, with a reason     | The reason says what to do, such as to store a key of SubQ. Then send the version again                                                          |
| It has been read for a long time | A long version can take many minutes. If the container was restarted, it begins again by itself. Withdraw the request if you do not want to wait |
| It stays like this for hours     | `docker compose logs pi-roam` says why, for example that a proxy in front of BAAG refuses something                                              |
