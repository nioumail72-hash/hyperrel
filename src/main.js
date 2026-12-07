import './style.css';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { Studio } from './studio.js';
import { BUILTIN, svgDataUri } from './assets.js';
import { $, $$ } from './util.js';

gsap.registerPlugin(ScrollTrigger);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const fine = matchMedia('(pointer: fine)').matches;

// Défilement fluide + synchronisation avec ScrollTrigger
const lenis = new Lenis({ lerp: 0.09, smoothWheel: !reduced });
lenis.on('scroll', ScrollTrigger.update);
gsap.ticker.add((t) => lenis.raf(t * 1000));
gsap.ticker.lagSmoothing(0);

// Illustrations du hero : les mêmes SVG que le catalogue
for (const img of $$('[data-art]')) {
  const def = BUILTIN.find((b) => b.id === img.dataset.art);
  if (def) img.src = svgDataUri(def.svg);
}

// Titre : révélation ligne par ligne
if (!reduced) {
  gsap.set('#h1 .ln > span', { yPercent: 115, rotate: 3 });
  gsap.to('#h1 .ln > span', { yPercent: 0, rotate: 0, duration: 1.1, ease: 'expo.out', stagger: 0.12, delay: 0.15 });
  gsap.from('.hero-copy > *:not(h1)', { y: 26, opacity: 0, duration: 0.9, ease: 'power3.out', stagger: 0.09, delay: 0.55 });
  gsap.from('.float', { scale: 0.7, opacity: 0, y: 60, duration: 1.2, ease: 'back.out(1.5)', stagger: 0.12, delay: 0.4 });
  gsap.from('.chip', { scale: 0.6, opacity: 0, duration: 0.7, ease: 'back.out(2.4)', stagger: 0.1, delay: 1.1 });

  // Flottement + « changement de couleur » des visuels (rotation de teinte CSS)
  $$('.float').forEach((el, i) => {
    gsap.to(el, { y: i % 2 ? 16 : -16, rotate: i % 2 ? 2.5 : -2.5, duration: 3 + i * 0.5, ease: 'sine.inOut', yoyo: true, repeat: -1 });
    gsap.to(el.querySelector('img'), { filter: `sepia(1) saturate(5) hue-rotate(${i * 70 + 300}deg)`, duration: 3.2, ease: 'sine.inOut', yoyo: true, repeat: -1, delay: i * 0.5 });
  });
  gsap.to('.marquee .track', { xPercent: -50, duration: 28, ease: 'none', repeat: -1 });

  // Parallaxe du hero à la souris
  const art = $('#hero-art');
  if (fine && art) {
    window.addEventListener('pointermove', (e) => {
      const x = e.clientX / innerWidth - 0.5, y = e.clientY / innerHeight - 0.5;
      gsap.to('.orb.o1', { x: x * 60, y: y * 40, duration: 1.2 });
      gsap.to('.orb.o2', { x: -x * 80, y: -y * 50, duration: 1.4 });
      gsap.to('.float', { x: (i) => x * (14 + i * 8), duration: 1, overwrite: 'auto' });
    });
  }

  // Révélations au scroll
  gsap.from('.step', { scrollTrigger: { trigger: '.steps', start: 'top 80%' }, y: 60, opacity: 0, duration: 0.9, stagger: 0.14, ease: 'power3.out' });
  gsap.from('.tile', { scrollTrigger: { trigger: '.grid', start: 'top 82%' }, y: 40, opacity: 0, scale: 0.96, duration: 0.8, stagger: 0.08, ease: 'power3.out' });
  gsap.from('.shops-in > *', { scrollTrigger: { trigger: '.shops', start: 'top 75%' }, y: 40, opacity: 0, duration: 0.8, stagger: 0.12, ease: 'power3.out' });
  $$('.sec-title').forEach((t) => gsap.from(t, { scrollTrigger: { trigger: t, start: 'top 88%' }, y: 40, opacity: 0, duration: 0.9, ease: 'expo.out' }));
}

// Curseur personnalisé + boutons magnétiques (souris uniquement)
if (fine && !reduced) {
  const cur = $('#cursor');
  const mx = gsap.quickTo(cur, 'x', { duration: 0.25, ease: 'power3' });
  const my = gsap.quickTo(cur, 'y', { duration: 0.25, ease: 'power3' });
  window.addEventListener('pointermove', (e) => { mx(e.clientX); my(e.clientY); });
  document.addEventListener('pointerover', (e) => cur.classList.toggle('hot', !!e.target.closest('button, a, input, label, .card')));
  $$('.magnetic').forEach((b) => {
    const bx = gsap.quickTo(b, 'x', { duration: 0.4, ease: 'power3' });
    const by = gsap.quickTo(b, 'y', { duration: 0.4, ease: 'power3' });
    b.addEventListener('pointermove', (e) => {
      const r = b.getBoundingClientRect();
      bx((e.clientX - r.left - r.width / 2) * 0.25);
      by((e.clientY - r.top - r.height / 2) * 0.35);
    });
    b.addEventListener('pointerleave', () => { bx(0); by(0); });
  });
} else {
  $('#cursor').remove();
}

// Navigation : ancres via Lenis, barre qui se range en descendant
$$('a[href^="#"]').forEach((a) => a.addEventListener('click', (e) => {
  const t = document.querySelector(a.getAttribute('href'));
  if (t) { e.preventDefault(); lenis.scrollTo(t, { offset: -70, duration: 1.4 }); }
}));
ScrollTrigger.create({ start: 80, onUpdate: (s) => $('#nav').classList.toggle('solid', s.scroll() > 80) });

// Studio
const studio = new Studio();
studio.onClose = () => lenis.start();
const launch = (opts) => { lenis.stop(); studio.open(opts); };
$$('[data-open]').forEach((b) => b.addEventListener('click', () => launch({})));
$$('[data-photo]').forEach((b) => b.addEventListener('click', () => launch({ photo: true })));

// Paramètres d'URL : ?studio=1 (caméra) · ?photo=1 (sur une photo) · ?demo=1 (mannequin simulé, développement)
const q = new URLSearchParams(location.search);
if (q.has('demo')) launch({ demo: true });
else if (q.has('photo')) launch({ photo: true });
else if (q.has('studio')) launch({});

window.__hyperrel = studio; // pratique pour le débogage
