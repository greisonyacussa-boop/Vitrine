# UltraView Vitrine — loja completa

Catálogo com pagamento online (Mercado Pago Checkout Pro), contas de cliente,
entrega automática de códigos e entrega manual acompanhada na plataforma.
WhatsApp é só suporte; nenhum pedido é finalizado pelo WhatsApp.

## Arquitetura (gratuita)
- **Vercel Hobby**: página estática (`index.html` + `assets/store.js`) e
  funções serverless em `api/` (config, checkout, webhook).
- **Supabase Free**: Postgres + Auth. Produtos, pedidos, estoque de códigos,
  entregas, RLS e RPCs atômicas/idempotentes em `supabase/migrations/`.
- **Mercado Pago**: sem mensalidade, taxa por venda. Checkout Pro +
  webhook com validação de assinatura; a entrega automática só libera
  após pagamento aprovado e conferido na API do Mercado Pago.

Sem as variáveis de ambiente, a página abre em modo "loja em configuração"
com o catálogo visível e o checkout desativado — nada quebra.

## Ativação (passos do dono, nesta ordem)
1. Criar projeto no Supabase (free). Em **SQL Editor**, rodar
   `supabase/migrations/20261218000000_store.sql` e depois `supabase/seed.sql`
   (importa os 183 produtos atuais, todos como entrega manual).
2. Criar sua conta de cliente na loja (botão Entrar > Criar conta) e, no
   SQL Editor do Supabase, promover seu usuário a admin:
   `update public.profiles set is_admin = true where email = 'SEU-EMAIL';`
3. Na Vercel (Settings > Environment Variables), cadastrar as variáveis de
   `.env.example` com os valores do Supabase (URL, anon key, service role key)
   e do Mercado Pago. Nunca colar segredo no código nem no chat.
4. No Mercado Pago Developers, criar a aplicação, pegar o Access Token de
   **teste** (`TEST-...`) e configurar o webhook para
   `https://SEU-DOMINIO/api/webhook/mercadopago` (evento de pagamentos),
   copiando o segredo do webhook para `MERCADOPAGO_WEBHOOK_SECRET`.
5. Redeploy na Vercel e compra de teste completa: produto manual (fica
   "entrega pendente" até enviar pelo painel Admin) e produto automático
   (cadastrar códigos no estoque do Admin, virar o produto para automático,
   comprar e conferir o código em Meus pedidos).
6. Trocar o Access Token de teste pelo de produção e repetir uma compra
   real de valor baixo.

## Operação
- **Admin** (conta com `is_admin`): cadastrar/editar produtos escolhendo
  entrega automática ou manual, adicionar códigos ao estoque, ver pedidos e
  enviar entregas manuais pendentes.
- Produto automático sem estoque aparece como esgotado e não vende.
- Se o estoque acabar entre o checkout e o pagamento, o item cai para a
  fila de entrega manual em vez de entregar código repetido.
