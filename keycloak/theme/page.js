// Runs in the head, before anything is drawn.
{
  const root = document.documentElement;
  // The build fills this in, from the files in `keycloak/looks`.
  const looks = {};
  // Keycloak keeps the name of the project in the address on every step. Anyone can
  // write something else there, so it only picks from the list.
  const project = new URLSearchParams(location.search).get('client_id') ?? '';
  const look = Object.hasOwn(looks, project) ? looks[project] : undefined;
  if (look) {
    root.dataset.look = project;
    // mode.js, which comes after this, leaves it alone.
    if (look.mode) root.dataset.mode = look.mode;
  }

  // What Keycloak's pages lack.
  addEventListener('DOMContentLoaded', () => {
    const byId = (id) => document.getElementById(id);

    // Stay signed in after the browser closes, without asking.
    const remember = byId('rememberMe');
    if (remember) remember.checked = true;

    if (look) byId('kc-header-wrapper').textContent = look.title;
    // Who signs in once more stands where the heading is on the other pages.
    const who = byId('kc-attempted-username');
    if (who) {
      const heading = document.createElement('h1');
      heading.id = who.id;
      heading.textContent = who.textContent;
      who.replaceWith(heading);
    }
    const heading = document.querySelector('h1').textContent.trim();
    document.title = `${heading} · ${byId('kc-header').textContent.trim()}`;
    // Some pages have one sentence, and say it twice.
    const text = document.querySelector('#kc-info-message .instruction');
    if (text?.textContent.trim() === heading) text.remove();

    // Keycloak's page only has the button.
    const add = byId('registerWebAuthn');
    if (add) {
      const why = document.createElement('p');
      why.textContent =
        'With it you sign in with your fingerprint, your face or the code of this device, and type no password.';
      add.before(why);
    }

    // For a screen reader: where the page itself begins, and why a field is wrong.
    document.querySelector('body > div').role = 'main';
    document.querySelector('header').role = 'none';
    for (const error of document.querySelectorAll('.ui-error[id]')) {
      // This one stands under the name, and is about the password too.
      const part = error.closest(error.id === 'input-error' ? 'form' : '.ui-field');
      for (const field of part.querySelectorAll('[aria-invalid="true"]'))
        field.setAttribute('aria-describedby', error.id);
    }
    // For the keyboard: the order in which things stand on the page.
    for (const part of document.querySelectorAll('[tabindex]')) part.removeAttribute('tabindex');
  });
}
