/** Agente do Eteria CBS, com foto como os agentes da plataforma Eteria. */
export const AGENTE = { nome: "Dimy", foto: "/agentes/dimy.png" };

export function AvatarAgente({ tamanho = 40, destaque = false }: { tamanho?: number; destaque?: boolean }) {
  const foto = (
    <img
      src={AGENTE.foto}
      alt={AGENTE.nome}
      width={tamanho}
      height={tamanho}
      className="block shrink-0 rounded-full object-cover ring-2 ring-electric-purple/40"
      style={{ width: tamanho, height: tamanho }}
    />
  );
  if (!destaque) return foto;
  return (
    <span className="relative flex items-center justify-center" style={{ width: tamanho * 1.6, height: tamanho * 1.6 }}>
      <span
        aria-hidden
        className="absolute inset-0 rounded-full"
        style={{ boxShadow: "0 0 70px 10px rgb(139 92 246 / 0.22), 0 0 110px 30px rgb(0 102 255 / 0.10)" }}
      />
      <span aria-hidden className="absolute inset-0 rounded-full border border-border-dark" />
      <span aria-hidden className="absolute rounded-full border border-border-dark" style={{ inset: tamanho * 0.15 }} />
      {foto}
      <span
        aria-hidden
        className="absolute rounded-full border-2 border-obsidian bg-success"
        style={{ width: tamanho * 0.16, height: tamanho * 0.16, right: tamanho * 0.36, bottom: tamanho * 0.36 }}
      />
    </span>
  );
}
