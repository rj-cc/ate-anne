import logoLight from "../assets/logo-light.png";
import logoDark from "../assets/logo-dark.png";

/** Horizontal "Ate Anne" logo that follows the app's resolved light/dark theme. */
export function BrandLogo({ height = 40 }: { height?: number }) {
  return (
    <span className="brand-logo" style={{ height }}>
      <img className="brand-logo-light" src={logoLight} alt="Ate Anne" draggable={false} />
      <img className="brand-logo-dark" src={logoDark} alt="Ate Anne" aria-hidden="true" draggable={false} />
    </span>
  );
}
