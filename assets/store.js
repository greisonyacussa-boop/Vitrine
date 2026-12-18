// UltraView storefront: catalog, cart, login, Mercado Pago checkout,
// customer orders with automatic/manual delivery, and the admin panel.
// WhatsApp is support-only; orders are never finalized through WhatsApp.

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const brl = (cents) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const state = {
  config: null,
  supabase: null,
  user: null,
  isAdmin: false,
  products: [],
  category: "Todos",
  search: "",
  cart: JSON.parse(localStorage.getItem("ultraview_cart") || "{}"),
  editingProductId: null,
};

const ORDER_STATUS = {
  awaiting_payment: "Aguardando pagamento",
  paid: "Pago",
  manual_pending: "Entrega pendente",
  delivered: "Entregue",
  cancelled: "Cancelado",
  expired: "Expirado",
};
const ITEM_STATUS = {
  pending: "Aguardando pagamento",
  delivered: "Entregue",
  manual_pending: "Entrega pendente (manual)",
  out_of_stock: "Entrega pendente (manual)",
};

function feedback(msg, ok = true) {
  const el = $("drawerFeedback");
  if (el) { el.textContent = msg; el.className = `text-center text-xs font-medium min-h-[1rem] ${ok ? "text-emerald-400" : "text-rose-400"}`; }
}

async function init() {
  try {
    state.config = await (await fetch("/api/config")).json();
  } catch { state.config = { configured: false }; }

  if (state.config.configured && window.supabase) {
    state.supabase = window.supabase.createClient(
      state.config.supabaseUrl, state.config.supabaseAnonKey);
    const { data } = await state.supabase.auth.getSession();
    state.user = data.session?.user || null;
    state.supabase.auth.onAuthStateChange(async (_e, session) => {
      state.user = session?.user || null;
      await refreshProfile();
      renderAccountButtons();
    });
    await refreshProfile();
  } else {
    $("configBanner")?.classList.remove("hidden");
  }
  await loadProducts();
  renderAccountButtons();
  renderCategories();
  renderProducts();
  renderCart();
  bindEvents();
  handleCheckoutReturn();
}

async function refreshProfile() {
  state.isAdmin = false;
  if (!state.supabase || !state.user) return;
  const { data } = await state.supabase
    .from("profiles").select("is_admin").eq("id", state.user.id).maybeSingle();
  state.isAdmin = Boolean(data?.is_admin);
}

async function loadProducts() {
  if (state.supabase) {
    const { data, error } = await state.supabase
      .from("public_catalog").select("*").order("sort_order");
    if (!error && data?.length) { state.products = data; return; }
  }
  // Fallback catalog (configuration pending / database empty): the store
  // still opens with the known catalog; checkout stays disabled.
  state.products = (window.DEFAULT_PRODUCTS || []).map((p, i) => ({
    id: p.id, name: p.name, category: p.category, group_name: p.group,
    badge_text: p.badgeText, subtitle: p.subtitle,
    price_cents: Math.round(p.price * 100),
    delivery_type: "manual", available_stock: null, sort_order: i,
  }));
}

function renderAccountButtons() {
  const btn = $("accountBtn");
  if (btn) btn.querySelector("span").textContent = state.user ? "Minha conta" : "Entrar";
  $("ordersBtn")?.classList.toggle("hidden", !state.user);
}

function categories() {
  return ["Todos", ...new Set(state.products.map((p) => p.category))];
}

function renderCategories() {
  $("categoryFilters").innerHTML = categories().map((c) => `
    <button type="button" data-cat="${esc(c)}"
      class="px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold border transition cursor-pointer ${
        state.category === c
          ? "bg-emerald-500 text-slate-950 border-emerald-400"
          : "bg-surface-850 text-slate-300 border-slate-700 hover:border-emerald-500/50"}">
      ${esc(c)}
    </button>`).join("");
}

function filtered() {
  return state.products.filter((p) =>
    (state.category === "Todos" || p.category === state.category) &&
    (!state.search || norm(`${p.name} ${p.category} ${p.subtitle || ""}`).includes(norm(state.search))));
}

function deliveryBadge(p) {
  if (p.delivery_type === "auto") {
    const out = p.available_stock !== null && p.available_stock !== undefined && p.available_stock <= 0;
    return out
      ? '<span class="text-[11px] font-bold text-rose-400">⚡ Automática • sem estoque</span>'
      : '<span class="text-[11px] font-bold text-emerald-400">⚡ Entrega automática</span>';
  }
  return '<span class="text-[11px] font-bold text-amber-300">🕐 Entrega manual</span>';
}

function renderProducts() {
  const list = filtered();
  $("counterLabel").innerHTML = `Exibindo <strong class="text-white">${list.length}</strong> produtos`;
  $("emptyState").classList.toggle("hidden", list.length > 0);
  const byCat = new Map();
  for (const p of list) {
    if (!byCat.has(p.category)) byCat.set(p.category, []);
    byCat.get(p.category).push(p);
  }
  $("productsGrid").innerHTML = [...byCat.entries()].map(([cat, items]) => `
    <details open class="rounded-2xl border border-slate-800 bg-surface-900/60 overflow-hidden">
      <summary class="px-5 py-4 cursor-pointer font-extrabold text-white flex justify-between">
        <span>${esc(cat)}</span><span class="text-xs text-slate-400">${items.length} itens</span>
      </summary>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 p-4">
        ${items.map((p) => {
          const qty = state.cart[p.id] || 0;
          const out = p.delivery_type === "auto" && p.available_stock != null && p.available_stock <= 0;
          return `
          <article class="rounded-2xl bg-surface-850 border border-slate-800 p-4 flex flex-col gap-2">
            <span class="text-[10px] font-extrabold tracking-widest text-cyan-400">${esc(p.badge_text || p.category)}</span>
            <h3 class="font-bold text-white text-sm leading-snug">${esc(p.name)}</h3>
            <p class="text-xs text-slate-400 flex-1">${esc(p.subtitle || "")}</p>
            ${deliveryBadge(p)}
            <div class="flex items-center justify-between mt-1">
              <span class="text-lg font-extrabold text-emerald-300">${brl(p.price_cents)}</span>
              ${qty ? `
                <span class="inline-flex items-center gap-2">
                  <button type="button" data-dec="${p.id}" class="w-8 h-8 rounded-lg bg-slate-800 text-white font-bold cursor-pointer">−</button>
                  <strong class="text-white">${qty}</strong>
                  <button type="button" data-inc="${p.id}" class="w-8 h-8 rounded-lg bg-slate-800 text-white font-bold cursor-pointer">+</button>
                </span>`
              : `<button type="button" data-add="${p.id}" ${out ? "disabled" : ""}
                   class="px-3.5 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 disabled:opacity-40 text-slate-950 text-xs font-extrabold cursor-pointer">
                   ${out ? "Sem estoque" : "Adicionar"}</button>`}
            </div>
          </article>`;
        }).join("")}
      </div>
    </details>`).join("");
}

function cartItems() {
  return Object.entries(state.cart)
    .map(([id, qty]) => ({ product: state.products.find((p) => p.id === Number(id)), qty }))
    .filter((x) => x.product && x.qty > 0);
}
function cartTotal() {
  return cartItems().reduce((s, x) => s + x.product.price_cents * x.qty, 0);
}
function saveCart() { localStorage.setItem("ultraview_cart", JSON.stringify(state.cart)); }

function renderCart() {
  const items = cartItems();
  const count = items.reduce((s, x) => s + x.qty, 0);
  for (const id of ["mobileCartBadge", "desktopCartBadge", "floatingCartCount"]) {
    if ($(id)) $(id).textContent = count;
  }
  for (const id of ["desktopCartTotal", "floatingCartTotal", "drawerTotalPrice"]) {
    if ($(id)) $(id).textContent = brl(cartTotal());
  }
  $("floatingCartBar").classList.toggle("hidden", count === 0);
  $("clearCartBtn").classList.toggle("hidden", count === 0);
  $("drawerItemSummary").textContent = `${count} ${count === 1 ? "item selecionado" : "itens selecionados"}`;
  $("cartItemsContainer").innerHTML = items.length ? items.map(({ product: p, qty }) => `
    <div class="rounded-xl bg-surface-850 border border-slate-800 p-3.5">
      <div class="flex justify-between gap-3">
        <div>
          <p class="text-sm font-bold text-white">${esc(p.name)}</p>
          ${deliveryBadge(p)}
        </div>
        <strong class="text-emerald-300 text-sm">${brl(p.price_cents * qty)}</strong>
      </div>
      <div class="flex items-center justify-between mt-2">
        <span class="inline-flex items-center gap-2">
          <button type="button" data-dec="${p.id}" class="w-7 h-7 rounded-lg bg-slate-800 text-white font-bold cursor-pointer">−</button>
          <strong class="text-white text-sm">${qty}</strong>
          <button type="button" data-inc="${p.id}" class="w-7 h-7 rounded-lg bg-slate-800 text-white font-bold cursor-pointer">+</button>
        </span>
        <button type="button" data-remove="${p.id}" class="text-xs font-semibold text-rose-400 cursor-pointer">Remover</button>
      </div>
    </div>`).join("")
    : '<p class="text-sm text-slate-400 text-center py-10">Seu carrinho está vazio.</p>';
  const btn = $("checkoutBtn");
  btn.disabled = count === 0;
  btn.querySelector("span").textContent = !state.config?.configured
    ? "Loja em configuração"
    : state.user ? "Pagar online (Mercado Pago)" : "Entrar e pagar online";
}

function setQty(id, qty) {
  if (qty <= 0) delete state.cart[id]; else state.cart[id] = Math.min(10, qty);
  saveCart(); renderCart(); renderProducts();
}

function openDrawer() {
  $("cartDrawer").classList.remove("translate-x-full");
  $("cartBackdrop").classList.remove("hidden");
}
function closeDrawer() {
  $("cartDrawer").classList.add("translate-x-full");
  $("cartBackdrop").classList.add("hidden");
}
function openModal(id) { $(id).classList.remove("hidden"); $(id).classList.add("flex"); }
function closeModal(id) { $(id).classList.add("hidden"); $(id).classList.remove("flex"); }

async function checkout() {
  if (!state.config?.configured) {
    feedback("A loja ainda está sendo configurada. Chama no suporte se precisar de algo agora.", false);
    return;
  }
  if (!state.user) { closeDrawer(); openModal("authModal"); return; }
  const btn = $("checkoutBtn");
  btn.disabled = true;
  feedback("Criando seu pedido e abrindo o pagamento…");
  try {
    const { data: { session } } = await state.supabase.auth.getSession();
    const res = await fetch("/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ items: cartItems().map(({ product, qty }) => ({ id: product.id, quantity: qty })) }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.checkoutUrl) {
      feedback(data.error === "out_of_stock"
        ? `Sem estoque automático para: ${data.product || "um item"}.`
        : "Não consegui abrir o pagamento. Tenta de novo em instantes.", false);
      btn.disabled = false;
      return;
    }
    state.cart = {}; saveCart();
    window.location.href = data.checkoutUrl;
  } catch {
    feedback("Falha de conexão ao abrir o pagamento.", false);
    btn.disabled = false;
  }
}

function handleCheckoutReturn() {
  const params = new URLSearchParams(location.search);
  const status = params.get("checkout");
  if (!status) return;
  history.replaceState({}, "", location.pathname);
  if (state.user) {
    openOrders();
    if (status === "success") {
      let tries = 0;
      const timer = setInterval(async () => {
        tries += 1;
        await renderOrders();
        if (tries >= 6) clearInterval(timer);
      }, 4000);
    }
  }
}

// ---------- Customer orders ----------
async function openOrders() {
  openModal("ordersModal");
  await renderOrders();
}
async function renderOrders() {
  const box = $("ordersList");
  if (!state.supabase || !state.user) { box.innerHTML = "<p class='text-sm text-slate-400'>Entre para ver seus pedidos.</p>"; return; }
  const { data: orders, error } = await state.supabase
    .from("orders").select("*").order("created_at", { ascending: false }).limit(30);
  if (error) { box.innerHTML = "<p class='text-sm text-rose-400'>Erro ao carregar pedidos.</p>"; return; }
  if (!orders.length) { box.innerHTML = "<p class='text-sm text-slate-400'>Você ainda não fez nenhum pedido.</p>"; return; }
  const { data: items } = await state.supabase
    .from("order_items").select("*").in("order_id", orders.map((o) => o.id));
  const itemIds = (items || []).map((i) => i.id);
  const { data: deliveries } = itemIds.length
    ? await state.supabase.from("deliveries").select("*").in("order_item_id", itemIds)
    : { data: [] };
  box.innerHTML = orders.map((o) => `
    <div class="rounded-xl bg-surface-850 border border-slate-800 p-4 space-y-2">
      <div class="flex justify-between text-sm">
        <strong class="text-white">Pedido ${esc(o.id.slice(0, 8))}</strong>
        <span class="font-bold text-cyan-300">${esc(ORDER_STATUS[o.status] || o.status)}</span>
      </div>
      <p class="text-xs text-slate-400">${new Date(o.created_at).toLocaleString("pt-BR")} • Total ${brl(o.total_cents)}</p>
      ${(items || []).filter((i) => i.order_id === o.id).map((i) => {
        const ds = (deliveries || []).filter((d) => d.order_item_id === i.id);
        return `<div class="border-t border-slate-800 pt-2">
          <p class="text-sm text-slate-200">${esc(i.name_snapshot)} × ${i.quantity}
            <span class="text-xs font-bold ${i.delivery_status === "delivered" ? "text-emerald-400" : "text-amber-300"}">
              — ${esc(ITEM_STATUS[i.delivery_status] || i.delivery_status)}</span></p>
          ${ds.map((d) => `<div class="mt-1.5 flex gap-2 items-start">
              <code class="flex-1 break-all rounded-lg bg-surface-950 border border-emerald-500/30 px-3 py-2 text-xs text-emerald-200">${esc(d.content)}</code>
              <button type="button" data-copy="${esc(d.content)}" class="px-2.5 py-2 rounded-lg bg-slate-800 text-xs font-bold text-white cursor-pointer">Copiar</button>
            </div>`).join("")}
        </div>`;
      }).join("")}
    </div>`).join("");
}

// ---------- Admin ----------
async function openAdmin() {
  openModal("adminModal");
  const denied = !state.user || !state.isAdmin;
  $("adminDenied").classList.toggle("hidden", !denied);
  $("adminWorkspace").classList.toggle("hidden", denied);
  if (!denied) await renderAdmin();
}

async function renderAdmin() {
  const sb = state.supabase;
  const [{ data: products }, { data: stock }, { data: orders }] = await Promise.all([
    sb.from("products").select("*").order("sort_order"),
    sb.from("delivery_stock").select("id,product_id,status"),
    sb.from("orders").select("*").order("created_at", { ascending: false }).limit(50),
  ]);
  const stockCount = (pid) => (stock || []).filter((s) => s.product_id === pid && s.status === "available").length;

  $("adminStockProduct").innerHTML = (products || [])
    .filter((p) => p.delivery_type === "auto")
    .map((p) => `<option value="${p.id}">${esc(p.name)} (estoque: ${stockCount(p.id)})</option>`).join("")
    || '<option value="">Nenhum produto automático</option>';

  $("adminProductsList").innerHTML = (products || []).map((p) => `
    <div class="flex flex-wrap items-center gap-2 rounded-xl bg-surface-850 border border-slate-800 px-3.5 py-2.5">
      <div class="flex-1 min-w-[180px]">
        <p class="text-sm font-bold text-white">${esc(p.name)} ${p.active ? "" : '<span class="text-rose-400 text-xs">(inativo)</span>'}</p>
        <p class="text-xs text-slate-400">${esc(p.category)} • ${brl(p.price_cents)} •
          ${p.delivery_type === "auto" ? `⚡ automática (estoque ${stockCount(p.id)})` : "🕐 manual"}</p>
      </div>
      <button type="button" data-edit-product="${p.id}" class="px-3 py-1.5 rounded-lg bg-slate-800 text-xs font-bold text-white cursor-pointer">Editar</button>
      <button type="button" data-toggle-product="${p.id}" data-active="${p.active}" class="px-3 py-1.5 rounded-lg bg-slate-800 text-xs font-bold text-amber-300 cursor-pointer">${p.active ? "Desativar" : "Ativar"}</button>
    </div>`).join("");

  const pendingOrders = (orders || []).filter((o) => ["manual_pending", "paid"].includes(o.status));
  let items = [];
  if (pendingOrders.length) {
    const { data } = await sb.from("order_items").select("*")
      .in("order_id", pendingOrders.map((o) => o.id))
      .in("delivery_status", ["manual_pending", "out_of_stock"]);
    items = data || [];
  }
  $("adminPendingList").innerHTML = items.length ? items.map((i) => `
    <div class="rounded-xl bg-surface-850 border border-amber-500/30 p-3.5 space-y-2">
      <p class="text-sm text-white font-bold">${esc(i.name_snapshot)} × ${i.quantity}
        <span class="text-xs text-amber-300">— entrega pendente</span></p>
      <textarea id="manual-${i.id}" rows="2" placeholder="Cole aqui o acesso/código/instruções para o cliente"
        class="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-sm text-white"></textarea>
      <button type="button" data-send-manual="${i.id}"
        class="px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 text-xs font-extrabold cursor-pointer">
        Enviar entrega e marcar entregue</button>
    </div>`).join("")
    : '<p class="text-sm text-slate-400">Nenhuma entrega manual pendente. 🎉</p>';

  $("adminOrdersList").innerHTML = (orders || []).slice(0, 15).map((o) => `
    <p class="text-xs text-slate-300">${new Date(o.created_at).toLocaleString("pt-BR")} •
      <strong class="text-white">${esc(o.id.slice(0, 8))}</strong> • ${brl(o.total_cents)} •
      <span class="text-cyan-300 font-bold">${esc(ORDER_STATUS[o.status] || o.status)}</span></p>`).join("");
}

function fillProductForm(p) {
  state.editingProductId = p?.id || null;
  $("prodName").value = p?.name || "";
  $("prodCategory").value = p?.category || "";
  $("prodGroup").value = p?.group_name || "";
  $("prodBadge").value = p?.badge_text || "";
  $("prodSubtitle").value = p?.subtitle || "";
  $("prodPrice").value = p ? (p.price_cents / 100).toFixed(2) : "";
  $("prodDeliveryType").value = p?.delivery_type || "manual";
  $("prodFormTitle").textContent = p ? `Editar: ${p.name}` : "Novo produto";
}

// ---------- Events ----------
function bindEvents() {
  document.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-add],[data-inc],[data-dec],[data-remove],[data-cat],[data-copy],[data-edit-product],[data-toggle-product],[data-send-manual]");
    if (!t) return;
    if (t.dataset.add) setQty(t.dataset.add, (state.cart[t.dataset.add] || 0) + 1);
    if (t.dataset.inc) setQty(t.dataset.inc, (state.cart[t.dataset.inc] || 0) + 1);
    if (t.dataset.dec) setQty(t.dataset.dec, (state.cart[t.dataset.dec] || 0) - 1);
    if (t.dataset.remove) setQty(t.dataset.remove, 0);
    if (t.dataset.cat) { state.category = t.dataset.cat; renderCategories(); renderProducts(); }
    if (t.dataset.copy) { await navigator.clipboard.writeText(t.dataset.copy); t.textContent = "Copiado!"; }
    if (t.dataset.editProduct) {
      const { data } = await state.supabase.from("products").select("*").eq("id", t.dataset.editProduct).single();
      fillProductForm(data);
      $("prodName").focus();
    }
    if (t.dataset.toggleProduct) {
      await state.supabase.from("products")
        .update({ active: t.dataset.active !== "true" }).eq("id", t.dataset.toggleProduct);
      await loadProducts(); renderProducts(); renderAdmin();
    }
    if (t.dataset.sendManual) {
      const content = $(`manual-${t.dataset.sendManual}`).value.trim();
      if (!content) return;
      const { data, error } = await state.supabase.rpc("admin_send_manual_delivery", {
        p_order_item_id: t.dataset.sendManual, p_content: content,
      });
      if (error || data !== "delivered") { alert("Não consegui enviar a entrega. Confere e tenta de novo."); return; }
      renderAdmin();
    }
  });

  $("searchInput").addEventListener("input", (e) => {
    state.search = e.target.value;
    $("clearSearchBtn").classList.toggle("hidden", !state.search);
    renderProducts();
  });
  $("clearSearchBtn").addEventListener("click", () => {
    state.search = ""; $("searchInput").value = ""; renderProducts();
  });
  $("resetFiltersBtn")?.addEventListener("click", () => {
    state.search = ""; state.category = "Todos"; $("searchInput").value = "";
    renderCategories(); renderProducts();
  });
  $("expandAllBtn")?.addEventListener("click", () =>
    document.querySelectorAll("#productsGrid details").forEach((d) => { d.open = true; }));
  $("collapseAllBtn")?.addEventListener("click", () =>
    document.querySelectorAll("#productsGrid details").forEach((d) => { d.open = false; }));

  for (const id of ["openCartMobileBtn", "openCartDesktopBtn", "floatingCartBtn"]) {
    $(id)?.addEventListener("click", openDrawer);
  }
  $("closeCartBtn").addEventListener("click", closeDrawer);
  $("cartBackdrop").addEventListener("click", closeDrawer);
  $("clearCartBtn").addEventListener("click", () => { state.cart = {}; saveCart(); renderCart(); renderProducts(); });
  $("checkoutBtn").addEventListener("click", checkout);

  $("accountBtn").addEventListener("click", () => {
    if (state.user) openOrders(); else openModal("authModal");
  });
  $("ordersBtn").addEventListener("click", openOrders);
  $("openAdminBtn").addEventListener("click", openAdmin);
  document.querySelectorAll("[data-close-modal]").forEach((b) =>
    b.addEventListener("click", () => closeModal(b.dataset.closeModal)));

  $("authForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("authEmail").value.trim();
    const password = $("authPassword").value;
    const mode = e.submitter?.value || "login";
    const msg = $("authMessage");
    if (!state.supabase) { msg.textContent = "Loja em configuração."; return; }
    const fn = mode === "signup" ? "signUp" : "signInWithPassword";
    const { data, error } = await state.supabase.auth[fn]({ email, password });
    if (error) { msg.textContent = "Não consegui entrar. Confere e-mail e senha."; return; }
    if (mode === "signup" && !data.session) {
      msg.textContent = "Conta criada! Confirma pelo e-mail e depois entra aqui.";
      return;
    }
    closeModal("authModal");
    await refreshProfile(); renderAccountButtons();
  });
  $("logoutBtn").addEventListener("click", async () => {
    await state.supabase?.auth.signOut();
    state.user = null; state.isAdmin = false;
    closeModal("ordersModal"); renderAccountButtons(); renderCart();
  });

  $("productForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      name: $("prodName").value.trim(),
      category: $("prodCategory").value.trim(),
      group_name: $("prodGroup").value.trim() || null,
      badge_text: $("prodBadge").value.trim() || null,
      subtitle: $("prodSubtitle").value.trim() || null,
      price_cents: Math.round(parseFloat($("prodPrice").value.replace(",", ".")) * 100),
      delivery_type: $("prodDeliveryType").value,
      active: true,
      updated_at: new Date().toISOString(),
    };
    if (!payload.name || !payload.category || !(payload.price_cents > 0)) return;
    let error;
    if (state.editingProductId) {
      ({ error } = await state.supabase.from("products").update(payload).eq("id", state.editingProductId));
    } else {
      payload.slug = `${norm(payload.name).replace(/[^a-z0-9]+/g, "-")}-${Date.now()}`;
      ({ error } = await state.supabase.from("products").insert(payload));
    }
    if (error) { alert("Erro ao salvar produto."); return; }
    fillProductForm(null);
    await loadProducts(); renderCategories(); renderProducts(); renderAdmin();
  });
  $("prodCancelEdit").addEventListener("click", () => fillProductForm(null));

  $("stockForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const productId = Number($("adminStockProduct").value);
    const codes = $("adminStockCodes").value.split("\n").map((s) => s.trim()).filter(Boolean);
    if (!productId || !codes.length) return;
    const { error } = await state.supabase.from("delivery_stock")
      .insert(codes.map((content) => ({ product_id: productId, content })));
    if (error) { alert("Erro ao adicionar códigos ao estoque."); return; }
    $("adminStockCodes").value = "";
    await loadProducts(); renderProducts(); renderAdmin();
  });
}

init();
