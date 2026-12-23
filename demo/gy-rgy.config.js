// The six places a name goes in the apps of demo/apps. In your own project, import from 'gy-rgy'.
import { csv, form, json, link, mail, pdf } from '../src/index.ts';

// `npm run demo` starts an app and sets these two.
const { DEMO_URL: url, DEMO_MAIL: mailFolder } = process.env;

// The app numbers its members. The list says who got which number, and the stops after it need it.
const numbers = new Map();

export default {
  url,
  stops: [
    form('Sign-up form', {
      path: '/',
      fill: { '#name': (person) => person.name, '#email': (person) => person.email },
      submit: 'button',
      read: '#member-name',
    }),
    json('Member API', {
      path: () => '/api/members',
      pick: (members, person) => {
        const member = members.find(({ email }) => email === person.email);
        numbers.set(person, member?.id);
        return member?.name;
      },
    }),
    link('Profile link', { path: (person) => `/members/${numbers.get(person)}`, pick: '#profile-link' }),
    mail('Welcome e-mail', { file: (person) => `${mailFolder}/${person.email}.eml` }),
    csv('Member list (CSV)', { path: '/members.csv' }),
    pdf('Badge (PDF)', { path: (person) => `/badges/${numbers.get(person)}.pdf` }),
  ],
};
