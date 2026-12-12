const DEGRADE =
  "radial-gradient(circle at 30% 24%, rgb(255 255 255 / 0.35) 0%, transparent 38%), " +
  "linear-gradient(140deg, #ffa24a 0%, #ff6b00 30%, #6f7cff 62%, #0066ff 100%)";

/** Orbe do assistente: grande, com anéis, na abertura; pequeno como avatar das respostas. */
export function Orbe({ tamanho = 36, aneis = false }: { tamanho?: number; aneis?: boolean }) {
  const esfera = (
    <span
      aria-hidden
      className="block shrink-0 rounded-full"
      style={{
        width: tamanho,
        height: tamanho,
        background: DEGRADE,
        boxShadow: aneis ? "0 0 60px 6px rgb(255 107 0 / 0.18), 0 0 90px 20px rgb(0 102 255 / 0.12)" : undefined,
      }}
    />
  );
  if (!aneis) return esfera;
  return (
    <span className="relative flex items-center justify-center" style={{ width: tamanho * 1.6, height: tamanho * 1.6 }}>
      <span aria-hidden className="absolute inset-0 rounded-full border border-border-dark" />
      <span aria-hidden className="absolute rounded-full border border-border-dark" style={{ inset: tamanho * 0.15 }} />
      {esfera}
    </span>
  );
}
