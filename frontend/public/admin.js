/* ==========================================================================
   FitGesty — admin.js (Lógica Operacional do Dashboard Bento & Command Palette)
   Governança: frontend-engineer (Regra Ponytail #24)
   ========================================================================== */

const userRole = localStorage.getItem('fit_role');
if (userRole !== 'admin') {
  window.location.href = '/login.html';
}

const escapeHtml = (val = '') =>
  String(val).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function logout() {
  localStorage.removeItem('fit_role');
  localStorage.removeItem('fit_token');
  window.location.href = '/login.html';
}

const openSections = new Set();

function toggleSection(id, card) {
  const section = document.getElementById(id);
  if (!section) return;
  const isOpen = openSections.has(id);
  if (isOpen) {
    section.classList.remove('expanded');
    section.classList.add('collapsed');
    openSections.delete(id);
    document.querySelectorAll(`.bento-card[data-target="${id}"]`).forEach(c => c.classList.remove('active'));
  } else {
    section.classList.remove('collapsed');
    section.classList.add('expanded');
    openSections.add(id);
    document.querySelectorAll(`.bento-card[data-target="${id}"]`).forEach(c => c.classList.add('active'));
    section.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function switchResTab(tabId, btn) {
  document.querySelectorAll('.res-tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.res-panel').forEach(p => p.classList.remove('active'));
  btn.classList.add('active');
  const panel = document.getElementById(tabId);
  if (panel) panel.classList.add('active');
}

async function req(url, method = 'GET', body = null) {
  const token = localStorage.getItem('fit_token');
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : null
  });
  return res.json();
}

async function deleteItem(endpoint, id) {
  if (!confirm('Deseja realmente excluir este item?')) return;
  await req(`/api/${endpoint}/${id}`, 'DELETE');
  loadAll();
}

async function loadAll() {
  try {
    const [dash, members, resources, tasks, ann] = await Promise.all([
      req('/api/dashboard'),
      req('/api/members'),
      req('/api/resources'),
      req('/api/tasks'),
      req('/api/announcements')
    ]);

    if (dash) {
      const elM = document.getElementById('metric-alunos'); if (elM) elM.textContent = dash.membersCount || 0;
      const elP = document.getElementById('metric-pcd'); if (elP) elP.textContent = dash.pcdCount || 0;
      const elT = document.getElementById('metric-tasks'); if (elT) elT.textContent = dash.tasksCount || 0;
      const elR = document.getElementById('metric-recursos'); if (elR) elR.textContent = dash.resourcesAllocatedCount || 0;
    }

    if (members) {
      const mBody = document.getElementById('tableMembers'); mBody.innerHTML = '';
      if (members.length === 0) {
        mBody.innerHTML = '<tr><td colspan="6" style="color:var(--text-muted);text-align:center;padding:1.5rem;">Nenhum aluno cadastrado.</td></tr>';
      } else {
        members.forEach(m => {
          const statClass = m.status === 'Ativo' ? 'badge-success' : 'badge-warning';
          mBody.innerHTML += `<tr>
            <td><strong>${escapeHtml(m.name)}</strong></td>
            <td style="color:var(--text-secondary)">${escapeHtml(m.email)}</td>
            <td><span class="obsidian-badge">${escapeHtml(m.plan)}</span></td>
            <td>${m.accessibilityNeeds ? `<span class="badge badge-warning">${escapeHtml(m.accessibilityNeeds)}</span>` : '<span style="color:var(--text-muted)">Nenhuma</span>'}</td>
            <td><span class="badge ${statClass}">${escapeHtml(m.status)}</span></td>
            <td><button class="tactile-btn btn-outline-subtle" style="padding:4px 10px;font-size:0.75rem;color:var(--danger)" onclick="deleteItem('members','${m.id}')">Excluir</button></td>
          </tr>`;
        });
      }
    }

    if (resources) {
      const eqBody = document.getElementById('tableEquipamentos'); eqBody.innerHTML = '';
      const spBody = document.getElementById('tableEspacos'); spBody.innerHTML = '';
      const equips = resources.filter(r => r.category === 'Equipamento');
      const espacos = resources.filter(r => r.category !== 'Equipamento');

      if (equips.length === 0) {
        eqBody.innerHTML = '<tr><td colspan="5" style="color:var(--text-muted);text-align:center;padding:1.5rem;">Nenhum equipamento cadastrado.</td></tr>';
      } else {
        equips.forEach(r => {
          const condClass = r.condition === 'Disponível' ? 'badge-success' : r.condition === 'Manutenção' ? 'badge-danger' : 'badge-warning';
          eqBody.innerHTML += `<tr>
            <td><strong>${escapeHtml(r.name)}</strong></td>
            <td style="color:var(--text-secondary)">${escapeHtml(r.location)}</td>
            <td><strong>${r.available}</strong> livres (Total: ${r.quantity})</td>
            <td><span class="badge ${condClass}">${escapeHtml(r.condition)}</span></td>
            <td><button class="tactile-btn btn-outline-subtle" style="padding:4px 10px;font-size:0.75rem;color:var(--danger)" onclick="deleteItem('resources','${r.id}')">Excluir</button></td>
          </tr>`;
        });
      }

      if (espacos.length === 0) {
        spBody.innerHTML = '<tr><td colspan="5" style="color:var(--text-muted);text-align:center;padding:1.5rem;">Nenhum espaço cadastrado.</td></tr>';
      } else {
        espacos.forEach(r => {
          const condClass = r.condition === 'Disponível' ? 'badge-success' : r.condition === 'Manutenção' ? 'badge-danger' : 'badge-warning';
          spBody.innerHTML += `<tr>
            <td><strong>${escapeHtml(r.name)}</strong></td>
            <td style="color:var(--text-secondary)">${escapeHtml(r.location)}</td>
            <td><strong>${r.available}</strong> livres (Total: ${r.quantity})</td>
            <td><span class="badge ${condClass}">${escapeHtml(r.condition)}</span></td>
            <td><button class="tactile-btn btn-outline-subtle" style="padding:4px 10px;font-size:0.75rem;color:var(--danger)" onclick="deleteItem('resources','${r.id}')">Excluir</button></td>
          </tr>`;
        });
      }
    }

    if (tasks) {
      const tBody = document.getElementById('tableTasks'); tBody.innerHTML = '';
      if (tasks.length === 0) {
        tBody.innerHTML = '<tr><td colspan="6" style="color:var(--text-muted);text-align:center;padding:1.5rem;">Nenhuma tarefa cadastrada.</td></tr>';
      } else {
        tasks.forEach(t => {
          const prioClass = t.priority === 'Alta' ? 'badge-danger' : t.priority === 'Média' ? 'badge-warning' : 'badge-success';
          const statClass = t.status === 'Concluída' ? 'badge-success' : t.status === 'Em andamento' ? 'badge-warning' : 'badge-danger';
          tBody.innerHTML += `<tr>
            <td><strong>${escapeHtml(t.title)}</strong></td>
            <td style="color:var(--text-secondary)">${escapeHtml(t.responsible)}</td>
            <td><span class="badge ${prioClass}">${escapeHtml(t.priority)}</span></td>
            <td>${escapeHtml(t.dueDate)}</td>
            <td><span class="badge ${statClass}">${escapeHtml(t.status)}</span></td>
            <td><button class="tactile-btn btn-outline-subtle" style="padding:4px 10px;font-size:0.75rem;color:var(--danger)" onclick="deleteItem('tasks','${t.id}')">Excluir</button></td>
          </tr>`;
        });
      }
    }

    if (ann) {
      const aBody = document.getElementById('tableAnnouncements'); aBody.innerHTML = '';
      if (ann.length === 0) {
        aBody.innerHTML = '<tr><td colspan="4" style="color:var(--text-muted);text-align:center;padding:1.5rem;">Nenhum comunicado publicado.</td></tr>';
      } else {
        ann.forEach(a => {
          aBody.innerHTML += `<tr>
            <td><strong>${escapeHtml(a.title)}</strong></td>
            <td><span class="obsidian-badge">${escapeHtml(a.audience)}</span></td>
            <td style="font-size:0.8rem;color:var(--text-secondary)">${escapeHtml(a.message.slice(0,60))}…</td>
            <td><button class="tactile-btn btn-outline-subtle" style="padding:4px 10px;font-size:0.75rem;color:var(--danger)" onclick="deleteItem('announcements','${a.id}')">Excluir</button></td>
          </tr>`;
        });
      }
    }
  } catch (err) {
    console.error('Erro ao carregar dados:', err);
  }
}

document.getElementById('formMember').onsubmit = async (e) => {
  e.preventDefault();
  const plan = document.getElementById('memPlan').value;
  if (!plan) { alert('Selecione um plano para o aluno.'); return; }
  await req('/api/members', 'POST', {
    name: document.getElementById('memName').value,
    email: document.getElementById('memEmail').value,
    phone: document.getElementById('memPhone').value,
    plan,
    status: document.getElementById('memStatus').value,
    accessibilityNeeds: document.getElementById('memAccess').value
  });
  e.target.reset(); loadAll();
};

document.getElementById('formResource').onsubmit = async (e) => {
  e.preventDefault();
  await req('/api/resources', 'POST', {
    name: document.getElementById('resName').value,
    category: document.getElementById('resCategory').value,
    quantity: Number(document.getElementById('resQty').value),
    available: Number(document.getElementById('resAvail').value),
    location: document.getElementById('resLoc').value,
    condition: document.getElementById('resCond').value,
    notes: document.getElementById('resNotes').value
  });
  e.target.reset(); loadAll();
};

document.getElementById('formTask').onsubmit = async (e) => {
  e.preventDefault();
  await req('/api/tasks', 'POST', {
    title: document.getElementById('tskTitle').value,
    responsible: document.getElementById('tskResp').value,
    priority: document.getElementById('tskPriority').value,
    status: 'Pendente',
    dueDate: document.getElementById('tskDate').value
  });
  e.target.reset(); loadAll();
};

document.getElementById('formAnn').onsubmit = async (e) => {
  e.preventDefault();
  await req('/api/announcements', 'POST', {
    title: document.getElementById('annTitle').value,
    audience: document.getElementById('annAudience').value,
    message: document.getElementById('annMsg').value
  });
  e.target.reset(); loadAll();
};

// ── COMMAND PALETTE (Cmd+K) ──
const cmdkModal = document.getElementById('cmdKModal');
const cmdkSearch = document.getElementById('cmdkSearch');
const cmdkBtn = document.getElementById('cmdKBtn');

function openCmdK() {
  if (!cmdkModal) return;
  cmdkModal.classList.add('active');
  if (cmdkSearch) {
    cmdkSearch.value = '';
    cmdkSearch.focus();
  }
  filterCmdK('');
}

function closeCmdK() {
  if (cmdkModal) cmdkModal.classList.remove('active');
}

if (cmdkBtn) cmdkBtn.onclick = openCmdK;
if (cmdkModal) {
  cmdkModal.onclick = (e) => { if (e.target === cmdkModal) closeCmdK(); };
}

window.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (cmdkModal) cmdkModal.classList.contains('active') ? closeCmdK() : openCmdK();
  } else if (e.key === 'Escape' && cmdkModal && cmdkModal.classList.contains('active')) {
    closeCmdK();
  }
});

function filterCmdK(query) {
  const q = query.toLowerCase();
  document.querySelectorAll('.cmdk-item').forEach(item => {
    const text = item.textContent.toLowerCase();
    item.style.display = text.includes(q) ? 'flex' : 'none';
  });
}

if (cmdkSearch) cmdkSearch.oninput = (e) => filterCmdK(e.target.value);

document.querySelectorAll('.cmdk-item').forEach(item => {
  item.onclick = () => {
    const action = item.dataset.action;
    closeCmdK();
    if (action === 'logout') logout();
    else if (action === 'toggle-contrast') document.body.classList.toggle('high-contrast');
    else if (action && action.startsWith('sec-')) toggleSection(action, null);
  };
});

// ── Acessibilidade ──
const contrastBtn = document.querySelector('#contrastButton');
if (contrastBtn) {
  contrastBtn.addEventListener('click', () => {
    document.body.classList.toggle('high-contrast');
    contrastBtn.setAttribute('aria-pressed', document.body.classList.contains('high-contrast'));
  });
}

const fontBtn = document.querySelector('#fontButton');
if (fontBtn) {
  fontBtn.addEventListener('click', () => {
    document.body.classList.toggle('large-font');
    fontBtn.setAttribute('aria-pressed', document.body.classList.contains('large-font'));
  });
}

window.onload = loadAll;
