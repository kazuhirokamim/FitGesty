// FitGesty Admin - Módulo de Gestão de Leads Qualificados
// Arquitetura soberana com persistência SQLite WAL

async function loadLeads() {
  const token = localStorage.getItem('fit_token');
  const metricLeads = document.getElementById('metric-leads');
  const tableBody = document.getElementById('tableLeads');

  if (!tableBody) return;

  try {
    const res = await fetch('/api/leads', {
      headers: {
        'Authorization': `Bearer ${token}`
      }
    });

    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        tableBody.innerHTML = '<tr><td colspan="6" class="text-muted">Acesso restrito ao perfil de Administrador.</td></tr>';
      }
      return;
    }

    const leads = await res.json();

    if (metricLeads) {
      metricLeads.textContent = leads.length;
    }

    if (leads.length === 0) {
      tableBody.innerHTML = '<tr><td colspan="6" class="text-muted" style="text-align:center;padding:2rem;">Nenhum lead capturado até o momento.</td></tr>';
      return;
    }

    tableBody.innerHTML = '';
    leads.forEach(l => {
      const cleanPhone = (l.whatsapp || '').replace(/\D/g, '');
      const waLink = cleanPhone ? `https://wa.me/55${cleanPhone}` : '#';
      const dateStr = l.created_at ? new Date(l.created_at).toLocaleString('pt-BR') : '—';
      const utmInfo = l.utm_source ? `${l.utm_source}${l.utm_campaign ? ' / ' + l.utm_campaign : ''}` : 'Direto';

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td style="font-size:0.85rem;color:var(--text-muted);white-space:nowrap;">${dateStr}</td>
        <td><strong>${escapeHtml(l.nome)}</strong></td>
        <td>
          <a href="${waLink}" target="_blank" rel="noopener noreferrer" style="color:var(--primary);text-decoration:none;font-weight:600;display:inline-flex;align-items:center;gap:4px;">
            <span>💬</span> ${escapeHtml(l.whatsapp)}
          </a>
        </td>
        <td>
          <span class="badge" style="background:rgba(139,92,246,0.15);color:var(--primary-light);border:1px solid rgba(139,92,246,0.3);">
            ${escapeHtml(l.segmento || 'Não informado')}
          </span>
          <span style="font-size:0.8rem;color:var(--text-muted);margin-left:4px;">
            (${escapeHtml(l.tamanho_alunos || '—')} alunos)
          </span>
        </td>
        <td>
          <span class="badge" style="background:rgba(16,185,129,0.15);color:#10b981;border:1px solid rgba(16,185,129,0.3);">
            ${escapeHtml(l.status || 'novo')}
          </span>
        </td>
        <td style="font-size:0.8rem;color:var(--text-muted);max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(utmInfo)}">
          ${escapeHtml(utmInfo)}
        </td>
      `;
      tableBody.appendChild(tr);
    });
  } catch (err) {
    console.error('Erro ao carregar leads:', err);
    tableBody.innerHTML = '<tr><td colspan="6" class="text-danger">Erro ao carregar leads da API.</td></tr>';
  }
}

// Inicia escuta para atualização conjunta no load
if (typeof window !== 'undefined') {
  const prevLoadAll = window.loadAll;
  window.loadAll = async function() {
    if (typeof prevLoadAll === 'function') {
      try { await prevLoadAll(); } catch (e) { console.error(e); }
    }
    await loadLeads();
  };
}
