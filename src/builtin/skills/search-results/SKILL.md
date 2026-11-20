---
name: search-results
description: Read a search engine's results page and answer from the pages behind it, not from the snippets.
---

# Answering from a search

## Read the result list

The results page is a file in this chat. Run `toc <path>` to see its headings, then `toc -s "## Results" <path>` for the list. Each result has a title, a link and a snippet.

## Treat a snippet as a lead, not an answer

A snippet is two lines the search engine chose. It is enough to pick which result to open, and never enough to answer from. Quote a snippet only when the page behind it could not be opened, and say that is what you are doing.

## Open the best result

Call `read_page` with the URL of the single most promising result. Read its headings with `toc`, then the one section that answers the question.

## Answer and cite

Name the page you read and the section you used. If the first result did not answer, say so and open the second. Do not summarise the whole result list instead of answering.
