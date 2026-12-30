/// <reference lib="dom" />
import { ask } from '@vyoh/server/page';
import { signIn, signOut, startDemo, useUser } from '@vyoh/server/sign-in/page';
import { createElement as h, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

const any = {
  '~standard': { version: 1, vendor: 'test', validate: (value: unknown) => ({ value }) },
} as const;

function Notes() {
  const user = useUser();
  const [said, say] = useState('');
  const [notes, setNotes] = useState<number[]>([]);
  useEffect(() => {
    // As from a server that takes a moment.
    const timer = setTimeout(() => setNotes(Array.from({ length: 80 }, (_, nr) => nr)), 300);
    return () => clearTimeout(timer);
  }, []);
  const button = (text: string, onClick: () => void) =>
    h('button', { type: 'button', key: text, onClick }, text);
  return h(
    'main',
    null,
    h(
      'header',
      { style: { position: 'sticky', top: 0, background: 'white' } },
      h(
        'p',
        { id: 'who' },
        user === undefined ? 'waiting' : user ? `${user.name}, ${user.role}` : 'nobody',
      ),
      h('p', { id: 'said' }, said),
      button('Sign in', signIn),
      button('Sign out', () =>
        signOut().then(
          ({ everywhere }) => say(`everywhere: ${everywhere}`),
          (error) => say(error.name),
        ),
      ),
      button('Look around', startDemo),
      button('Ask', () =>
        ask('/api/notes', any).then(
          () => say('yes'),
          (error) => say(error.name),
        ),
      ),
    ),
    notes.map((nr) => h('p', { key: nr, style: { height: '4rem' } }, `Note ${nr}`)),
  );
}

createRoot(document.querySelector('#root') as Element).render(h(Notes));
