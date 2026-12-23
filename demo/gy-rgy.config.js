// The six places a name goes in the demo app. In your own project, import from 'gy-rgy'.
import { csv, form, json, mail, page, pdf } from '../src/index.ts';

// `npm run demo` starts the app and sets these two.
const url = process.env.DEMO_URL;
const mailFolder = process.env.DEMO_MAIL;
const member = (person) => `email=${encodeURIComponent(person.email)}`;

export default {
  url,
  stops: [
    form('Sign-up form', {
      path: '/',
      fill: { '#name': (person) => person.name, '#email': (person) => person.email },
      submit: 'button',
      read: '#member-name',
    }),
    json('Member API', { path: (person) => `/api/member?${member(person)}`, pick: (data) => data.name }),
    page('Profile link', { path: (person) => `/member?${member(person)}`, pick: '#profile-link' }),
    mail('Welcome e-mail', { file: (person) => `${mailFolder}/${person.email}.eml` }),
    csv('Member list (CSV)', { path: '/members.csv' }),
    pdf('Badge (PDF)', { path: (person) => `/badge.pdf?${member(person)}` }),
  ],
};
