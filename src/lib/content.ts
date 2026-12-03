import { Github, Linkedin, Mail, MapPin, Phone } from "lucide-react";

export type Project = {
  index: string;
  title: string;
  tagline: string;
  description: string;
  stack: string[];
  image: string; // public path
  demo: string | null;
  demoFallbackLabel?: string;
  github: string;
  packageUrl?: string;
  packageLabel?: string;
  sourceLabel?: string;
  status?: string;
  signal?: string;
  /** Hex accent used in the card glow + corner marks */
  accent: string;
  /** Year shipped */
  year: string;
};

export const PROJECTS: Project[] = [
  {
    index: "01",
    title: "Chatify",
    tagline: "Real-time chat, end-to-end.",
    description:
      "A real-time chat app built with React, Node/Express, MongoDB and Socket.IO — featuring typing indicators, online presence and message delivery tracking. JWT + cookies auth with password recovery and protected user flows.",
    stack: ["React", "Node.js", "Express", "MongoDB", "Socket.IO", "JWT", "Cookies"],
    image: "/projects/chatify.webp?v=20260619-login",
    demo: "https://chatify-ten-rho.vercel.app/",
    github: "https://github.com/MohammedGhazal09/Chatify",
    signal: "Live",
    accent: "#22d3ee",
    year: "2024",
  },
  {
    index: "02",
    title: "PLASHOE",
    tagline: "Full-stack MERN commerce.",
    description:
      "A full-stack MERN e-commerce platform with product catalog and filtering, persistent cart, coupons/discounts and a complete checkout flow. Includes an order-tracking timeline, user accounts with addresses and order history, and MapTiler integration on the contact page.",
    stack: ["React", "Node.js", "Express", "MongoDB", "MapTiler", "JWT", "Tailwind"],
    image: "/projects/plashoe.webp?v=20260619",
    demo: "https://plashoe-frontend-flax.vercel.app",
    github: "https://github.com/MohammedGhazal09/PLASHOE",
    signal: "Live",
    accent: "#a78bfa",
    year: "2024",
  },
  {
    index: "03",
    title: "Clutch",
    tagline: "Live multiplayer trivia with AI questions.",
    description:
      "An online multiplayer trivia game with AI-generated questions, live rooms, synchronized timers and realtime scoring. Currently in active private testing — a public demo is on the way.",
    stack: ["React", "Node.js", "Socket.io", "OpenAI", "MongoDB"],
    image: "/projects/clutch.svg",
    demo: null,
    demoFallbackLabel: "Demo soon",
    github: "https://github.com/Mohammed-dev01/Clutch/tree/merge",
    signal: "Private Testing",
    accent: "#fbbf24",
    year: "2025",
    status: "In Development",
  },
  {
    index: "04",
    title: "LinkedIn Apply Assistant",
    tagline: "Local-first job workflow assistant.",
    description:
      "An open-source CLI and visible-browser assistant for LinkedIn job workflows. It supports search reports, fill-only assist sessions, prepare-only apply audits, dry-run validation, local report review, updater flows and public quality/security checks while keeping submissions user-controlled.",
    stack: ["Python", "Playwright", "Scrapling", "PyYAML", "Node.js", "GitHub Actions", "Ruff"],
    image: "/projects/linkedin-apply-assistant.svg",
    demo: null,
    github: "https://github.com/MohammedGhazal09/linkedin-apply-assistant",
    packageUrl: "https://www.npmjs.com/package/linkedin-apply-assistant",
    packageLabel: "Package",
    sourceLabel: "Repository",
    signal: "Open Source",
    accent: "#0a66c2",
    year: "2026",
    status: "Open Source",
  },
];

export type Role = {
  index: string;
  company: string;
  title: string;
  period: string;
  location?: string;
  highlights: string[];
  link?: string;
};

export const ROLES: Role[] = [
  {
    index: "01",
    company: "Alsaqefah",
    title: "Full-Stack Engineer",
    period: "01/2026 — Present",
    highlights: [
      "Engineered full-stack features for enterprise-level applications serving thousands of users within a structured team environment.",
      "Partnered with senior engineers and QA to deliver high-quality solutions on time and within scope.",
      "Maintained high code quality standards through peer reviews, documentation, and adherence to team coding conventions.",
      "Drove continuous improvement initiatives by identifying bottlenecks, proposing technical solutions, and actively contributing to the team's long-term engineering goals.",
    ],
  },
];

export type Channel = {
  icon: typeof Mail;
  label: string;
  value: string;
  href?: string;
};

export const CHANNELS: Channel[] = [
  {
    icon: Mail,
    label: "Email",
    value: "mohammedghazal01@outlook.com",
    href: "mailto:mohammedghazal01@outlook.com",
  },
  { icon: Phone, label: "Phone", value: "+966 58 102 6649", href: "tel:+966581026649" },
  { icon: MapPin, label: "Location", value: "Madinah · GMT+3" },
  {
    icon: Github,
    label: "GitHub",
    value: "@MohammedGhazal09",
    href: "https://github.com/MohammedGhazal09",
  },
  {
    icon: Linkedin,
    label: "LinkedIn",
    value: "Mohammed Hamzah Ghazal",
    href: "https://www.linkedin.com/in/mohammed-ghazal-784153231",
  },
];
