# The looks of the projects

One file for each project that shows its own look at sign-in, named after the project. There is none yet: a project adds its look when it starts to use the shared sign-in. Every other project gets the look of the platform's own pages, `packages/ui/looks/platform.css`.

These files are copies, written by `copyLook` in [`../scripts/lib/look.ts`](../scripts/lib/look.ts), which takes over only tokens and fonts. Change a look in the project, and copy it again. The tests refuse a file here that has anything the copy would not write.
