// Proporções das imagens oficiais em public/marca (largura / altura).
const PROPORCAO_LOGO = 1419 / 292;
const PROPORCAO_SIMBOLO = 745 / 342;

export function Logo({ tamanho = 28, produto = true }: { tamanho?: number; produto?: boolean }) {
  return (
    <span className="inline-flex items-end select-none" style={{ gap: tamanho * 0.35 }}>
      <img
        src="/marca/eteria-logo.png"
        alt="Eteria"
        height={tamanho}
        width={Math.round(tamanho * PROPORCAO_LOGO)}
        style={{ height: tamanho, width: "auto" }}
      />
      {produto && (
        // Mesma altura de letra do logotipo, em branco, com o ponto no degradê laranja.
        <span
          className="inline-flex items-end font-bold tracking-tight text-pure-white"
          style={{ fontSize: tamanho * 1.36, lineHeight: 0.74 }}
        >
          CBS
          <span
            aria-hidden
            className="rounded-full"
            style={{
              width: tamanho * 0.26,
              height: tamanho * 0.26,
              marginLeft: tamanho * 0.08,
              background: "linear-gradient(135deg, #ffb066 0%, #ff6b00 55%, #e04e00 100%)",
            }}
          />
        </span>
      )}
    </span>
  );
}

/** Símbolo EIA, usado como avatar do assistente. */
export function Simbolo({ altura = 14 }: { altura?: number }) {
  return (
    <img
      src="/marca/eia-simbolo.png"
      alt=""
      aria-hidden
      height={altura}
      width={Math.round(altura * PROPORCAO_SIMBOLO)}
      style={{ height: altura, width: "auto" }}
    />
  );
}
