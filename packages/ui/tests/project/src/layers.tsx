import { Button } from '@vyoh/ui/button';
import { Dialog } from '@vyoh/ui/dialog';
import { Field } from '@vyoh/ui/field';
import { IconButton } from '@vyoh/ui/icon-button';
import { ellipsisIcon, xIcon } from '@vyoh/ui/icons';
import { Messages, tell } from '@vyoh/ui/message';
import { Popover } from '@vyoh/ui/popover';
import { Tooltip } from '@vyoh/ui/tooltip';
import { type ReactNode, useState } from 'react';

function Share({ name, children }: { name: string; children?: ReactNode }) {
  return (
    <Popover
      aria-label={name}
      button={(props) => (
        <Button {...props} variant="outline">
          {name}
        </Button>
      )}
    >
      {children ?? <p>Ann may look, and Ben may change what is on this page.</p>}
    </Popover>
  );
}

function Hint({ name }: { name: string }) {
  return (
    <Tooltip text="Goes for good in 30 days, with every copy of it">
      {(props) => (
        <Button {...props} variant="quiet">
          {name}
        </Button>
      )}
    </Tooltip>
  );
}

const CORNERS = ['top-1 left-1', 'top-1 right-1', 'bottom-1 left-1', 'bottom-1 right-1'];

/** A popover and a tooltip in each corner of the window. */
export function CornersPage() {
  return (
    <main>
      {CORNERS.map((corner, i) => (
        <div key={corner} className={`fixed flex flex-col ${corner}`}>
          <Share name={`Share ${i}`} />
          <Hint name={`Bin ${i}`} />
        </div>
      ))}
    </main>
  );
}

export function LayersPage() {
  const [undone, setUndone] = useState(0);
  const [lines, setLines] = useState(1);
  const [open, setOpen] = useState(false);
  const [gone, setGone] = useState(0);
  const onGone = () => setGone((times) => times + 1);
  const undo = { label: 'Undo', onClick: () => setUndone((times) => times + 1) };
  return (
    <main className="grid min-h-[200vh] content-start justify-items-start gap-4 p-4">
      <h1>Layers</h1>
      <output>Undone {undone} times</output>
      <output>Gone {gone} times</output>
      <Share name="Share">
        <p>Ann may look.</p>
        <Button onClick={() => setLines(lines + 1)}>Add someone</Button>
        {Array.from({ length: lines }, (_, i) => (
          <p key={String(i)}>Someone {i + 1}</p>
        ))}
      </Share>
      <Share name="Long">
        {Array.from({ length: 60 }, (_, i) => (
          <p key={String(i)}>Line {i + 1}</p>
        ))}
      </Share>
      <Hint name="Bin" />
      <Tooltip text="Look again" isName>
        {(props) => (
          <Button {...props} variant="outline" icon>
            ↻
          </Button>
        )}
      </Tooltip>
      <div className="flex">
        <IconButton icon={ellipsisIcon} label="More of it" />
        <IconButton icon={xIcon} label="Close it" />
      </div>
      <Tooltip text="Who may see this page">
        {(about) => (
          <Popover
            button={(props) => (
              <Button {...about} {...props} variant="outline">
                Both
              </Button>
            )}
          >
            Only you.
          </Popover>
        )}
      </Tooltip>
      <Button onClick={() => tell('Page removed.', undo)}>Remove</Button>
      <Button onClick={() => tell('Saved.')}>Save</Button>
      <Button onClick={() => setTimeout(tell, 1_000, 'New version.', { ...undo, onGone })}>
        Later
      </Button>
      <Button onClick={() => setOpen(true)}>Ask</Button>
      <Dialog title="Sure?" open={open} onClose={() => setOpen(false)}>
        <Field label="Name" autoComplete="off" />
        <div className="ui-dialog-buttons">
          <Hint name="Bin in it" />
          <Share name="Share in it">
            <Share name="Even more" />
          </Share>
          <Popover
            onBeforeToggle={(event) => event.preventDefault()}
            button={(props) => <Button {...props}>Never</Button>}
          />
          <Button onClick={() => tell('Removed in it.', undo)}>Remove in it</Button>
          <Button
            onClick={() => {
              tell('Saved, and closed.');
              setOpen(false);
            }}
          >
            Save and close
          </Button>
        </div>
        <Messages close="Close" />
      </Dialog>
      <Messages close="Close" />
    </main>
  );
}
