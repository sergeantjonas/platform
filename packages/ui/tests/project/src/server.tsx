// Draws every part as a server does, and prints each with what React said about it.

import { StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import { Part, parts } from './parts.tsx';

const drawn: Record<string, { html: string; said: string[] }> = {};
for (const name of Object.keys(parts)) {
  const said: string[] = [];
  console.error = (...words) => said.push(words.join(' '));
  let html = '';
  try {
    html = renderToString(
      <StrictMode>
        <Part name={name} />
      </StrictMode>,
    );
  } catch (error) {
    said.push(String(error));
  }
  drawn[name] = { html, said };
}
console.log(JSON.stringify(drawn));
