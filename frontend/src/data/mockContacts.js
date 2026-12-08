export const people = [
  {
    id: 1,
    name: 'Ananya Sen',
    handle: 'ananya_sen',
    initials: 'AS',
    color: '#DDEEEB',
    status: 'Active now',
    bio: 'MCA student who enjoys design, music and meaningful conversations.',
  },
  {
    id: 2,
    name: 'Rahul Das',
    handle: 'rahul_das',
    initials: 'RD',
    color: '#e6e9f5',
    status: 'Active 10 minutes ago',
    bio: 'Learning web development and always ready to discuss new project ideas.',
  },
  {
    id: 3,
    name: 'Priya Roy',
    handle: 'priya_roy',
    initials: 'PR',
    color: '#dceee9',
    status: 'Active today',
    bio: 'Student, note-maker and an enthusiastic problem solver.',
  },
  {
    id: 4,
    name: 'Arjun Ghosh',
    handle: 'arjun_g',
    initials: 'AG',
    color: '#f3e8db',
    status: 'Active yesterday',
    bio: 'Interested in coding, technology and building useful applications.',
  },
];

// Sidebar contacts (Arjun is directory-only)
export const contacts = [1, 2, 3];

export const history = {
  1: [
    { text: 'Hey! Have you started the project wireframes?', time: '10:30 AM', sent: false },
    { text: "Yes! I'm working on the chat dashboard now.", time: '10:31 AM', sent: true },
    { text: "Nice! Let's go through it together after class.", time: '10:32 AM', sent: false },
  ],
  2: [{ text: 'See you after class!', time: '9:45 AM', sent: false }],
  3: [{ text: "I'll share my notes later today.", time: 'Yesterday', sent: false }],
};

export const unreadCounts = {
  1: 2,
  2: 1,
  3: 0,
};
