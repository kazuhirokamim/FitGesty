/* ==========================================================================
   FitGesty — aluno.js (Painel Esportivo de Alta Performance & Gamificação)
   Governança: frontend-engineer (Regra Ponytail #24)
   ========================================================================== */

// Verificação de role de acesso
const userRole = localStorage.getItem('user_role') || localStorage.getItem('fit_role');
if (userRole !== 'aluno') {
  window.location.href = '/login.html';
}

function logout() {
  localStorage.removeItem('fit_role');
  localStorage.removeItem('fit_token');
  localStorage.removeItem('user_role');
  window.location.href = '/login.html';
}

const api = async (path, options = {}) => {
  const token = localStorage.getItem('fit_token');
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const response = await fetch(`/api${path}`, { headers, ...options });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) throw new Error(data?.error || 'Erro na requisição');
  return data;
};

const state = {
  dashboard: null,
  resources: [],
  announcements: [],
  workouts: []
};

const escapeHtml = (value = '') =>
  String(value).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ── WORKOUT CHECKLIST & GAMIFICAÇÃO ──
const DEFAULT_WORKOUTS = [
  { id: 'w1', name: 'Aquecimento Manguito Rotador', meta: '2 séries × 15 reps', xp: 50, completed: true },
  { id: 'w2', name: 'Supino Reto com Halteres', meta: '4 séries × 10 reps (28kg)', xp: 100, completed: true },
  { id: 'w3', name: 'Puxada Frontal Aberta', meta: '4 séries × 12 reps (60kg)', xp: 100, completed: false },
  { id: 'w4', name: 'Desenvolvimento Militar', meta: '3 séries × 10 reps (18kg)', xp: 75, completed: false },
  { id: 'w5', name: 'Cardio HIIT na Esteira', meta: '15 min alta intensidade', xp: 125, completed: false }
];

function initWorkouts() {
  const saved = localStorage.getItem('fit_today_workout');
  if (saved) {
    try { state.workouts = JSON.parse(saved); } catch (e) { state.workouts = DEFAULT_WORKOUTS; }
  } else {
    state.workouts = DEFAULT_WORKOUTS;
  }
  renderWorkouts();
  updateXPAndRings();
}

function toggleWorkout(id) {
  const item = state.workouts.find(w => w.id === id);
  if (!item) return;
  item.completed = !item.completed;
  localStorage.setItem('fit_today_workout', JSON.stringify(state.workouts));
  renderWorkouts();
  updateXPAndRings();
}

function renderWorkouts() {
  const container = document.getElementById('workoutList');
  if (!container) return;

  container.innerHTML = state.workouts.map(w => `
    <article class="workout-item ${w.completed ? 'completed' : ''}" onclick="toggleWorkout('${w.id}')" role="button" tabindex="0" aria-pressed="${w.completed}">
      <div class="workout-check">
        ${w.completed ? '✓' : ''}
      </div>
      <div class="workout-info">
        <div class="workout-title">${escapeHtml(w.name)}</div>
        <div class="workout-meta">${escapeHtml(w.meta)}</div>
      </div>
      <div class="workout-xp-pill">+${w.xp} XP</div>
    </article>
  `).join('');

  const completedCount = state.workouts.filter(w => w.completed).length;
  const progressLabel = document.getElementById('workoutProgressLabel');
  if (progressLabel) {
    progressLabel.textContent = `${completedCount} de ${state.workouts.length} concluídos (${Math.round((completedCount/state.workouts.length)*100)}%)`;
  }
}

function updateXPAndRings() {
  const baseXP = 2100;
  const earnedXP = state.workouts.filter(w => w.completed).reduce((acc, w) => acc + w.xp, 0);
  const totalXP = baseXP + earnedXP;
  const maxXP = 3000;
  const xpPercent = Math.min(100, Math.round((totalXP / maxXP) * 100));

  const xpValEl = document.getElementById('xpValue');
  if (xpValEl) xpValEl.textContent = `${totalXP.toLocaleString('pt-BR')} / ${maxXP.toLocaleString('pt-BR')} XP`;

  const xpFillEl = document.getElementById('xpFill');
  if (xpFillEl) xpFillEl.style.width = `${xpPercent}%`;

  const xpRemainingEl = document.getElementById('xpRemaining');
  if (xpRemainingEl) xpRemainingEl.textContent = `${maxXP - totalXP} XP`;

  // Anéis Apple Fitness Style (Move, Exercise, Stand)
  // Move (Calorias): ~540 base + 40 por exercício
  const calories = 480 + (state.workouts.filter(w => w.completed).length * 40);
  const calPercent = Math.min(100, Math.round((calories / 600) * 100));
  const ringMove = document.getElementById('ringMove');
  if (ringMove) {
    const circumference = 2 * Math.PI * 72; // r=72 -> ~452
    ringMove.style.strokeDashoffset = circumference - (circumference * (calPercent / 100));
  }
  const valMove = document.getElementById('valMove');
  if (valMove) valMove.textContent = `${calories} / 600 kcal`;

  // Exercise (Minutos): ~25 base + 10 por exercício
  const exercise = 20 + (state.workouts.filter(w => w.completed).length * 8);
  const exPercent = Math.min(100, Math.round((exercise / 30) * 100));
  const ringExercise = document.getElementById('ringExercise');
  if (ringExercise) {
    const circumference = 2 * Math.PI * 56; // r=56 -> ~351
    ringExercise.style.strokeDashoffset = circumference - (circumference * (exPercent / 100));
  }
  const valEx = document.getElementById('valExercise');
  if (valEx) valEx.textContent = `${exercise} / 30 min`;

  // Overall Score
  const overallStat = document.getElementById('overallStat');
  if (overallStat) {
    const avg = Math.round((calPercent + exPercent + 83) / 3);
    overallStat.textContent = `${avg}%`;
  }
}

// ── RECURSOS EM TEMPO REAL ──
function renderResources() {
  const eqBody = document.getElementById('tableEquipmentsBody');
  const spBody = document.getElementById('tableSpacesBody');

  const equipamentos = state.resources.filter(r => r.category === 'Equipamento');
  const espacos = state.resources.filter(r => r.category !== 'Equipamento');

  if (eqBody) {
    eqBody.innerHTML = equipamentos.length
      ? equipamentos.map(rec => {
          const isIndisponivel = rec.available === 0;
          const badgeClass = isIndisponivel ? 'badge-danger' : 'badge-success';
          return `<tr>
            <td><strong>${escapeHtml(rec.name)}</strong></td>
            <td style="color:var(--text-secondary)">${escapeHtml(rec.location)}</td>
            <td><span class="badge ${badgeClass}">${escapeHtml(rec.condition || (isIndisponivel ? 'Indisponível' : 'Disponível'))}</span></td>
            <td><strong>${rec.available}</strong> livres (de ${rec.quantity})</td>
          </tr>`;
        }).join('')
      : `<tr><td colspan="4" style="color:var(--text-muted);text-align:center;padding:1.5rem;">Nenhum equipamento cadastrado no momento.</td></tr>`;
  }

  if (spBody) {
    spBody.innerHTML = espacos.length
      ? espacos.map(rec => {
          const isIndisponivel = rec.available === 0;
          const badgeClass = isIndisponivel ? 'badge-danger' : 'badge-success';
          return `<tr>
            <td><strong>${escapeHtml(rec.name)}</strong></td>
            <td style="color:var(--text-secondary)">${escapeHtml(rec.location)}</td>
            <td><span class="badge ${badgeClass}">${escapeHtml(rec.condition || (isIndisponivel ? 'Lotado' : 'Disponível'))}</span></td>
            <td><strong>${rec.available}</strong> vagas (de ${rec.quantity})</td>
          </tr>`;
        }).join('')
      : `<tr><td colspan="4" style="color:var(--text-muted);text-align:center;padding:1.5rem;">Nenhuma sala cadastrada no momento.</td></tr>`;
  }
}

// ── MURAL DE COMUNICADOS ──
function renderAnnouncements() {
  const mural = document.getElementById('muralContainer');
  if (!mural) return;

  const relevant = state.announcements.filter(
    a => a.audience === 'Todos' || a.audience === 'Alunos' || a.audience === 'Todos os alunos'
  );

  mural.innerHTML = relevant.length
    ? relevant.map(ann => `
        <article class="card-announcement">
          <h3>${escapeHtml(ann.title)}</h3>
          <p>${escapeHtml(ann.message)}</p>
        </article>
      `).join('')
    : '<p style="color:var(--text-muted);font-size:0.85rem;padding:1rem 0;">Nenhum comunicado no momento.</p>';
}

// ── INICIALIZAÇÃO ──
async function loadAll() {
  try {
    const [resources, announcements] = await Promise.all([
      api('/resources'),
      api('/announcements')
    ]);
    Object.assign(state, { resources, announcements });
    renderResources();
    renderAnnouncements();
  } catch (err) {
    console.error('Erro ao carregar dados do aluno:', err);
  }
}

// ── ACESSIBILIDADE ──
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

window.onload = () => {
  initWorkouts();
  loadAll();
};
