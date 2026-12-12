"""E-mails de autenticação do Supabase com a marca Eteria.

Uso:
    python -m scripts.emails_supabase                 # gera os HTML em supabase/templates/
    python -m scripts.emails_supabase --aplicar       # gera e aplica no projeto pela Management API

Para aplicar: SUPABASE_ACCESS_TOKEN (supabase.com/dashboard/account/tokens) e SUPABASE_PROJECT_REF
(o identificador do projeto, o trecho antes de .supabase.co). APP_BASE_URL define de onde vem o logo.
"""
import os
import sys
from pathlib import Path

import httpx

SITE = os.environ.get("APP_BASE_URL", "https://eteria-cbs.onrender.com").rstrip("/")
PASTA = Path("supabase/templates")

# Cores do design system Eteria
FUNDO, CARTAO, BORDA, TEXTO, CINZA, AZUL, LARANJA = "#090908", "#141418", "#1f1f24", "#ffffff", "#a1a1aa", "#0066ff", "#ff6b00"
SAUDACAO = "{{ if .Data.nome }}Olá, {{ .Data.nome }}{{ else }}Olá{{ end }}"


def layout(titulo: str, paragrafos: list[str], botao: tuple[str, str] | None, rodape: str) -> str:
    """HTML de e-mail em tabelas e estilos inline, que é o que os clientes de e-mail aceitam."""
    corpo = "".join(
        f'<p style="margin:0 0 16px;font-size:15px;line-height:24px;color:{CINZA};">{p}</p>' for p in paragrafos
    )
    cta = ""
    if botao:
        texto, link = botao
        cta = f"""
          <table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px;">
            <tr><td style="border-radius:8px;background:{AZUL};">
              <a href="{link}" style="display:inline-block;padding:14px 28px;font-size:15px;font-weight:600;color:{TEXTO};text-decoration:none;border-radius:8px;">{texto}</a>
            </td></tr>
          </table>
          <p style="margin:0 0 16px;font-size:12px;line-height:18px;color:#71717a;">Se o botão não funcionar, copie e cole este endereço no navegador:<br>
            <a href="{link}" style="color:{AZUL};word-break:break-all;">{link}</a></p>"""
    return f"""<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="dark">
  <title>{titulo}</title>
</head>
<body style="margin:0;padding:0;background:{FUNDO};font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:{FUNDO};">
    <tr><td align="center" style="padding:40px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
        <tr><td style="padding:0 8px 24px;">
          <img src="{SITE}/marca/eteria-logo.png" width="150" alt="Eteria" style="display:block;height:auto;border:0;">
        </td></tr>
        <tr><td style="background:{CARTAO};border:1px solid {BORDA};border-radius:12px;padding:36px 32px;">
          <h1 style="margin:0 0 20px;font-size:26px;line-height:32px;font-weight:700;color:{TEXTO};">{titulo}<span style="color:{LARANJA};">.</span></h1>
          {corpo}{cta}
          <p style="margin:8px 0 0;padding-top:20px;border-top:1px solid {BORDA};font-size:13px;line-height:20px;color:#71717a;">{rodape}</p>
        </td></tr>
        <tr><td style="padding:24px 8px 0;font-size:12px;line-height:18px;color:#52525b;">
          Eteria CBS · Assistente da Reforma Tributária<br>EterIA · Business OS
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>
"""


MODELOS = {
    "recovery": (
        "Crie uma nova senha no Eteria CBS",
        layout(
            "Crie uma nova senha",
            [
                f"{SAUDACAO}! Recebemos um pedido para redefinir a senha da sua conta no Eteria CBS ({{{{ .Email }}}}).",
                "Clique no botão para criar a nova senha. O link vale por pouco tempo e só pode ser usado uma vez.",
            ],
            ("Criar nova senha", "{{ .ConfirmationURL }}"),
            "Não pediu a troca? Ignore este e-mail: sua senha atual continua valendo.",
        ),
    ),
    "password_changed_notification": (
        "Sua senha do Eteria CBS foi alterada",
        layout(
            "Senha alterada",
            [
                f"{SAUDACAO}! A senha da sua conta no Eteria CBS ({{{{ .Email }}}}) acabou de ser alterada.",
                "Se foi você, está tudo certo e não precisa fazer nada.",
            ],
            ("Entrar no Eteria CBS", SITE),
            "Não reconhece esta alteração? Peça uma nova senha em “Esqueci a senha” e fale com o nosso suporte.",
        ),
    ),
    "confirmation": (
        "Confirme seu e-mail no Eteria CBS",
        layout(
            "Confirme seu e-mail",
            [f"{SAUDACAO}! Falta só confirmar o e-mail {{{{ .Email }}}} para começar a usar o Eteria CBS."],
            ("Confirmar e-mail", "{{ .ConfirmationURL }}"),
            "Não criou uma conta? Ignore este e-mail.",
        ),
    ),
    "email_change": (
        "Confirme seu novo e-mail no Eteria CBS",
        layout(
            "Confirme o novo e-mail",
            [f"{SAUDACAO}! Confirme {{{{ .NewEmail }}}} como o novo e-mail da sua conta no Eteria CBS."],
            ("Confirmar novo e-mail", "{{ .ConfirmationURL }}"),
            "Não pediu a troca? Ignore este e-mail: seu e-mail atual continua valendo.",
        ),
    ),
}


def gerar() -> None:
    PASTA.mkdir(parents=True, exist_ok=True)
    for chave, (assunto, html) in MODELOS.items():
        (PASTA / f"{chave}.html").write_text(html, encoding="utf-8")
        print(f"{PASTA / f'{chave}.html'}  (assunto: {assunto})")


def aplicar() -> None:
    token, projeto = os.environ.get("SUPABASE_ACCESS_TOKEN"), os.environ.get("SUPABASE_PROJECT_REF")
    if not token or not projeto:
        sys.exit("Defina SUPABASE_ACCESS_TOKEN e SUPABASE_PROJECT_REF para aplicar.")
    corpo: dict[str, object] = {}
    for chave, (assunto, html) in MODELOS.items():
        if chave.endswith("_notification"):
            tipo = chave.removesuffix("_notification")
            corpo[f"mailer_notifications_{tipo}_enabled"] = True
            corpo[f"mailer_subjects_{chave}"] = assunto
            corpo[f"mailer_templates_{chave}_content"] = html
        else:
            corpo[f"mailer_subjects_{chave}"] = assunto
            corpo[f"mailer_templates_{chave}_content"] = html
    resposta = httpx.patch(
        f"https://api.supabase.com/v1/projects/{projeto}/config/auth",
        headers={"Authorization": f"Bearer {token}"},
        json=corpo,
        timeout=60,
    )
    resposta.raise_for_status()
    print("Modelos aplicados no projeto", projeto)


if __name__ == "__main__":
    gerar()
    if "--aplicar" in sys.argv:
        aplicar()
