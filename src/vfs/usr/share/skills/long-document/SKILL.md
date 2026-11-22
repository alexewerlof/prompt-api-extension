---
name: long-document
description: Read a long page or file one section at a time, and cite the heading each answer came from.
---

# Reading a long document

A long document does not fit in the context window, and `cat` prints only its first part. Read it in this order.

## Find its shape

Run `toc <path>` and read the heading list. It prints each heading, its line range and its size in characters. Pick the two or three sections that could answer the question; leave the rest unread.

## Read one section

Run `toc -s "## Heading" <path>`, with the heading exactly as `toc` printed it, marker included.

If the reply ends with a continuation command, the section is longer than one read: run the `head`/`tail` command it names before answering.

## Answer from what you read

Name the section you used. If the sections you picked do not answer the question, say which ones you read and what is missing. Do not guess, and do not `cat` the whole file to be safe.
