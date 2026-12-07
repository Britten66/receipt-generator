import "./FloatingCurrency.css";

// Currency symbols only (no banknote images, which Canada restricts reproducing).
const SYMBOLS = ["$", "€", "£", "¥", "₹", "₩", "¢"];

/*
  Gold currency symbols drifting up and to the right behind the hero.
  Every symbol moves the same direction in a straight line; Math.random()
  picks each one's column, size, speed, start point and softness once, on
  page load. Plain CSS animations, so the browser runs them off the main thread.
  Decorative only: hidden from screen readers. With reduced motion turned on
  they stay still (see FloatingCurrency.css).
*/
const COUNT = 16;

// Picked once when the page loads (outside React rendering, so renders stay pure).
const ITEMS = Array.from({ length: COUNT }, (_, i) => {
  const duration = 26 + Math.random() * 30; // seconds for one trip
  return {
    symbol: SYMBOLS[i % SYMBOLS.length],
    x: Math.random() * 96, // % from the left
    y: 8 + Math.random() * 84, // % from the top, used only when motion is reduced
    size: 14 + Math.random() * 30, // px
    duration,
    delay: -Math.random() * duration, // negative, so the hero starts already filled
    drift: 40 + Math.random() * 80, // px to the right over one trip
    blur: Math.random() < 0.55 ? Math.random() * 2.5 : 0, // px, about half are soft
    opacity: 0.16 + Math.random() * 0.22,
  };
});

export default function FloatingCurrency() {
  const items = ITEMS;

  return (
    <div className="fc-layer" aria-hidden="true">
      {items.map((it, i) => (
        <span
          key={i}
          className="fc-item"
          style={{
            "--x": `${it.x}%`,
            "--y": `${it.y}%`,
            "--size": `${it.size}px`,
            "--d": `${it.duration}s`,
            "--delay": `${it.delay}s`,
            "--drift": `${it.drift}px`,
            "--blur": `${it.blur}px`,
            "--o": it.opacity,
          }}
        >
          {it.symbol}
        </span>
      ))}
    </div>
  );
}
