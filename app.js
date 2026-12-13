// app.js - Tamoile Taboo Game Logic
(() => {
  'use strict';

  // ============================================
  // GAME STATE
  // ============================================
  const state = {
    mode: null, // 'teams' | 'players'
    participants: [],
    rounds: 3,
    turnDuration: 60,
    currentRound: 1,
    currentTurnIndex: 0,
    scores: {},
    cards: [],
    usedCardIndices: new Set(),
    timer: null,
    timeLeft: 0,
    isTimerRunning: false,
    currentCard: null,
    muted: false,
    audioCtx: null,
    rafId: null,
    turnScore: 0
  };

  // ============================================
  // DOM ELEMENTS CACHE
  // ============================================
  const els = {};
  const screens = [
    'welcome', 'mode', 'settings', 'raffle', 'ready', 'play', 'summary'
  ];

  function cacheElements() {
    screens.forEach(s => {
      els[`screen${s.charAt(0).toUpperCase() + s.slice(1)}`] = document.getElementById(`screen-${s}`);
    });

    // Welcome
    els.btnStart = document.getElementById('btn-start');
    els.btnRules = document.getElementById('btn-rules');
    els.rulesModal = document.getElementById('rules-modal');
    els.btnCloseRules = document.getElementById('btn-close-rules');

    // Mode
    els.modeCards = document.querySelectorAll('.mode-options .mode-card');
    els.btnModeNext = document.getElementById('btn-mode-next');
    els.btnBackWelcome = document.getElementById('btn-back-welcome');

    // Settings
    els.participantsList = document.getElementById('participants-list');
    els.btnAddParticipant = document.getElementById('btn-add-participant');
    els.roundsStepper = document.getElementById('rounds-stepper');
    els.roundsValue = document.getElementById('rounds-value');
    els.btnRoundsMinus = document.getElementById('btn-rounds-minus');
    els.btnRoundsPlus = document.getElementById('btn-rounds-plus');
    els.durationStepper = document.getElementById('duration-stepper');
    els.durationValue = document.getElementById('duration-value');
    els.btnDurationMinus = document.getElementById('btn-duration-minus');
    els.btnDurationPlus = document.getElementById('btn-duration-plus');
    els.btnStartGame = document.getElementById('btn-start-game');
    els.btnBackMode = document.getElementById('btn-back-mode');
    els.participantsLabel = document.getElementById('participants-label');

    // Raffle
    els.raffleList = document.getElementById('raffle-list');
    els.raffleResult = document.getElementById('raffle-result');
    els.raffleWinnerName = document.getElementById('raffle-winner-name');
    els.btnRaffleContinue = document.getElementById('btn-raffle-continue');
    els.btnBackSettings = document.getElementById('btn-back-settings');

    // Ready
    els.readyRoundBadge = document.getElementById('ready-round-badge');
    els.readyCurrentPlayer = document.getElementById('ready-current-player');
    els.btnRevealCard = document.getElementById('btn-reveal-card');
    els.btnBackRaffle = document.getElementById('btn-back-raffle');

    // Play
    els.playCurrentPlayer = document.getElementById('play-current-player');
    els.playTurnScore = document.getElementById('play-turn-score');
    els.timerSvg = document.getElementById('timer-svg');
    els.timerCircle = document.getElementById('timer-circle');
    els.timerText = document.getElementById('timer-text');
    els.cardWord = document.getElementById('card-word');
    els.cardForbidden = document.getElementById('card-forbidden');
    els.btnSuccess = document.getElementById('btn-success');
    els.btnTaboo = document.getElementById('btn-taboo');
    els.playCard = document.getElementById('play-card');
    els.playRoundBadge = document.getElementById('play-round-badge');

    // Summary
    els.summaryHeader = document.getElementById('summary-header');
    els.summaryTurnPoints = document.getElementById('summary-turn-points');
    els.summaryLeaderboard = document.getElementById('summary-leaderboard');
    els.btnNextTurn = document.getElementById('btn-next-turn');
    els.btnNewGame = document.getElementById('btn-new-game');
    els.btnBackReady = document.getElementById('btn-back-ready');
    els.victoryCelebration = document.getElementById('victory-celebration');
    els.winnerName = document.getElementById('winner-name');
    els.confettiContainer = document.getElementById('confetti-container');

    // Global
    els.btnMute = document.getElementById('btn-mute');
    els.muteIcon = document.getElementById('mute-icon');
    els.unmuteIcon = document.getElementById('unmute-icon');
  }

  // ============================================
  // AUDIO SYNTHESIZER (Web Audio API)
  // ============================================
  function getAudioCtx() {
    if (!state.audioCtx) {
      try {
        state.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      } catch (e) {
        console.warn('Web Audio API not supported:', e);
        return null;
      }
    }
    if (state.audioCtx && state.audioCtx.state === 'suspended') {
      state.audioCtx.resume().catch(() => {});
    }
    return state.audioCtx;
  }

  function playTone(frequency, duration, type = 'sine', volume = 0.1, startTime = 0) {
    if (state.muted) return;
    const ctx = getAudioCtx();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = frequency;
    gain.gain.value = volume;
    osc.connect(gain);
    gain.connect(ctx.destination);
    const now = ctx.currentTime + startTime;
    osc.start(now);
    osc.stop(now + duration);
  }

  function playChord(frequencies, duration, type = 'sine', volume = 0.08) {
    frequencies.forEach(f => playTone(f, duration, type, volume));
  }

  const sounds = {
    click: () => playTone(800, 0.08, 'square', 0.06),
    pop: () => { playTone(600, 0.05, 'sine', 0.08); playTone(1200, 0.08, 'sine', 0.05); },
    success: () => { playTone(880, 0.1, 'sine', 0.1); playTone(1320, 0.15, 'sine', 0.08); },
    taboo: () => { playTone(200, 0.2, 'sawtooth', 0.1); playTone(150, 0.3, 'sawtooth', 0.08); },
    tick: () => playTone(1000, 0.02, 'square', 0.04),
    urgentTick: () => { playTone(1200, 0.03, 'square', 0.06); playTone(800, 0.03, 'square', 0.04); },
    buzzer: () => {
      playTone(150, 0.5, 'sawtooth', 0.15);
      playTone(100, 0.8, 'sawtooth', 0.1);
    },
    fanfare: () => {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((f, i) => playTone(f, 0.3, 'sine', 0.08, i * 0.1));
    },
    raffleTick: () => playTone(900, 0.03, 'sine', 0.05),
    raffleWin: () => {
      playChord([523.25, 659.25, 783.99], 0.4, 'sine', 0.1);
      setTimeout(() => playChord([783.99, 1046.5, 1318.5], 0.5, 'sine', 0.1), 300);
    },
    cardSwipe: () => { playTone(400, 0.05, 'sine', 0.06); playTone(800, 0.1, 'sine', 0.04); },
    modalOpen: () => { playTone(440, 0.08, 'sine', 0.06); playTone(660, 0.1, 'sine', 0.04); },
    modalClose: () => { playTone(660, 0.08, 'sine', 0.04); playTone(440, 0.1, 'sine', 0.06); }
  };

  // ============================================
  // UTILITIES
  // ============================================
  function showScreen(screenName) {
    screens.forEach(s => {
      const el = els[`screen${s.charAt(0).toUpperCase() + s.slice(1)}`];
      if (el) {
        el.classList.toggle('active', s === screenName);
        el.setAttribute('aria-hidden', s !== screenName);
      }
    });
    window.scrollTo(0, 0);
  }

  function generateId() {
    return Date.now().toString(36) + Math.random().toString(36).substr(2);
  }

  function shuffleArray(array) {
    const arr = [...array];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function getNextCard() {
    const available = state.cards.filter((_, i) => !state.usedCardIndices.has(i));
    if (available.length === 0) {
      state.usedCardIndices.clear();
      return getNextCard();
    }
    const card = available[Math.floor(Math.random() * available.length)];
    state.usedCardIndices.add(state.cards.indexOf(card));
    return card;
  }

  function formatTime(seconds) {
    return `${seconds}s`;
  }

  // ============================================
  // TIMER RING SVG
  // ============================================
  const RING_RADIUS = 54;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

  function updateTimerRing(progress) {
    const offset = RING_CIRCUMFERENCE * (1 - progress);
    els.timerCircle.style.strokeDashoffset = offset;

    els.timerCircle.classList.remove('warn', 'danger');
    els.timerText.classList.remove('warn', 'danger');
    if (progress <= 0.16) {
      els.timerCircle.classList.add('danger');
      els.timerText.classList.add('danger');
    } else if (progress <= 0.33) {
      els.timerCircle.classList.add('warn');
      els.timerText.classList.add('warn');
    }
  }

  function startTimer(duration) {
    state.timeLeft = duration;
    state.isTimerRunning = true;
    updateTimerRing(1);
    els.timerText.textContent = state.timeLeft;

    const tickInterval = 1000;
    let lastTick = Date.now();

    function tick() {
      if (!state.isTimerRunning) return;
      const now = Date.now();
      const elapsed = now - lastTick;
      if (elapsed >= tickInterval) {
        state.timeLeft = Math.max(0, state.timeLeft - Math.floor(elapsed / tickInterval));
        lastTick = now - (elapsed % tickInterval);

        const progress = state.timeLeft / duration;
        updateTimerRing(progress);
        els.timerText.textContent = state.timeLeft;

        if (state.timeLeft <= 0) {
          sounds.buzzer();
          endTurn();
        } else if (state.timeLeft <= 10) {
          sounds.urgentTick();
        } else if (state.timeLeft <= 20) {
          sounds.tick();
        }
      }
      state.rafId = requestAnimationFrame(tick);
    }

    state.rafId = requestAnimationFrame(tick);
  }

  function stopTimer() {
    state.isTimerRunning = false;
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
  }

  // ============================================
  // CARD ANIMATIONS
  // ============================================
  function animateCardExit(direction, callback) {
    const card = els.playCard;
    card.style.transition = 'transform 0.4s cubic-bezier(0.34, 1.56, 0.64, 1), opacity 0.3s ease';
    card.style.transform = direction === 'right'
      ? 'translateX(120%) rotate(12deg)'
      : 'translateX(-120%) rotate(-12deg)';
    card.style.opacity = '0';

    sounds.cardSwipe();

    setTimeout(() => {
      card.style.transition = 'none';
      card.style.transform = direction === 'right'
        ? 'translateX(-120%) rotate(-12deg)'
        : 'translateX(120%) rotate(12deg)';
      card.style.opacity = '0';
      callback();
      requestAnimationFrame(() => {
        card.style.transition = 'transform 0.4s cubic-bezier(0.34, 1.56, 0.64, 1), opacity 0.3s ease';
        card.style.transform = 'translateX(0) rotate(0)';
        card.style.opacity = '1';
      });
    }, 400);
  }

  function animateCardShake() {
    const card = els.playCard;
    card.style.animation = 'shake 0.4s ease';
    sounds.taboo();
    setTimeout(() => card.style.animation = '', 400);
  }

  // ============================================
  // RAFFLE ANIMATION
  // ============================================
  function runRaffle() {
    const participants = [...state.participants];
    const items = els.raffleList.querySelectorAll('.raffle-participant');
    let currentIndex = 0;
    let interval = 80;
    const totalDuration = 2500;
    const startTime = Date.now();

    function step() {
      const elapsed = Date.now() - startTime;
      const progress = Math.min(elapsed / totalDuration, 1);
      const easedProgress = 1 - Math.pow(1 - progress, 3);

      items.forEach((item, i) => item.classList.toggle('highlight', i === currentIndex));

      if (progress < 1) {
        currentIndex = (currentIndex + 1) % participants.length;
        sounds.raffleTick();
        interval = 80 + (easedProgress * 300);
        setTimeout(step, interval);
      } else {
        const winnerIndex = Math.floor(Math.random() * participants.length);
        items.forEach((item, i) => item.classList.toggle('highlight', i === winnerIndex));
        state.currentTurnIndex = winnerIndex;
        els.raffleWinnerName.textContent = participants[winnerIndex].name;
        els.raffleResult.classList.remove('hidden');
        els.btnRaffleContinue.classList.remove('hidden');
        els.btnBackSettings.classList.remove('hidden');
        sounds.raffleWin();
      }
    }

    step();
  }

  // ============================================
  // CONFETTI
  // ============================================
  function launchConfetti() {
    const container = els.confettiContainer;
    container.innerHTML = '';

    const colors = ['#f43f5e', '#10b981', '#8b5cf6', '#06b6d4', '#fbbf24', '#ec4899'];
    const pieceCount = 80;

    for (let i = 0; i < pieceCount; i++) {
      const piece = document.createElement('div');
      piece.className = 'confetti';
      piece.style.left = `${Math.random() * 100}%`;
      piece.style.background = colors[Math.floor(Math.random() * colors.length)];
      piece.style.animationDelay = `${Math.random() * 0.5}s`;
      piece.style.animationDuration = `${2 + Math.random() * 2}s`;
      piece.style.transform = `rotate(${Math.random() * 360}deg)`;
      container.appendChild(piece);
    }

    setTimeout(() => container.innerHTML = '', 4000);
  }

  // ============================================
  // SCREEN SETUP FUNCTIONS (UI updates only)
  // ============================================

  function setupWelcome() {
    // No dynamic updates needed
  }

  function setupMode() {
    els.modeCards.forEach(c => c.classList.remove('selected'));
    els.btnModeNext.disabled = true;
  }

  function setupSettings() {
    initSettingsParticipants();
    els.roundsValue.textContent = state.rounds;
    els.durationValue.textContent = formatTime(state.turnDuration);
  }

  function setupRaffle() {
    els.raffleList.innerHTML = '';
    state.participants.forEach(p => {
      const item = document.createElement('div');
      item.className = 'raffle-participant';
      item.textContent = p.name;
      els.raffleList.appendChild(item);
    });
    els.raffleResult.classList.add('hidden');
    els.btnRaffleContinue.classList.add('hidden');
    els.btnBackSettings.classList.add('hidden');
  }

  function setupReady() {
    const current = state.participants[state.currentTurnIndex];
    els.readyRoundBadge.textContent = `סבב ${state.currentRound} מתוך ${state.rounds}`;
    els.readyCurrentPlayer.textContent = current.name;
  }

  function setupPlay() {
    const current = state.participants[state.currentTurnIndex];
    els.playCurrentPlayer.textContent = current.name;
    els.playTurnScore.textContent = '+0';
    els.playRoundBadge.textContent = `סבב ${state.currentRound}/${state.rounds}`;

    state.currentCard = getNextCard();
    renderCard(state.currentCard);

    state.turnScore = 0;
    startTimer(state.turnDuration);
  }

  function setupSummary() {
    const current = state.participants[state.currentTurnIndex];
    const isLastTurnOfRound = state.currentTurnIndex === state.participants.length - 1;
    const isLastRound = state.currentRound === state.rounds && isLastTurnOfRound;

    if (isLastRound) {
      els.summaryHeader.textContent = 'המשחק הסתיים!';
      els.summaryTurnPoints.innerHTML = `<p class="turn-points">${current.name} קיבל${state.turnScore > 0 ? '+' : ''}${state.turnScore} נקודות בתור הזה</p>`;
      renderLeaderboard(true);
      els.btnNextTurn.classList.add('hidden');
      els.btnNewGame.classList.remove('hidden');
      els.btnBackReady.classList.add('hidden');
      els.victoryCelebration.classList.remove('hidden');
      const winner = [...state.participants].sort((a, b) => (state.scores[b.id] || 0) - (state.scores[a.id] || 0))[0];
      els.winnerName.textContent = `${winner.name} המנצח!`;
      launchConfetti();
      sounds.fanfare();
    } else {
      els.summaryHeader.textContent = 'נגמר הזמן!';
      els.summaryTurnPoints.innerHTML = `<p class="turn-points">${current.name} קיבל${state.turnScore > 0 ? '+' : ''}${state.turnScore} נקודות בתור הזה</p>`;
      renderLeaderboard(false);
      els.btnNextTurn.classList.remove('hidden');
      els.btnNewGame.classList.add('hidden');
      els.btnBackReady.classList.remove('hidden');
      els.victoryCelebration.classList.add('hidden');
      els.btnNextTurn.textContent = isLastTurnOfRound ? 'העבר לסבב הבא' : `העבר ל${state.mode === 'teams' ? 'קבוצה' : 'שחקן'} הבא`;
    }
  }

  // ============================================
  // HELPER FUNCTIONS
  // ============================================
  function initSettingsParticipants() {
    const defaults = state.mode === 'teams'
      ? ['קבוצה 1', 'קבוצה 2']
      : ['שחקן 1', 'שחקן 2'];

    state.participants = defaults.map((name, i) => ({ id: generateId(), name }));
    renderParticipantsList();
    updateAddButtonText();
    els.participantsLabel.textContent = state.mode === 'teams' ? 'קבוצות' : 'שחקנים';
  }

  function renderParticipantsList() {
    els.participantsList.innerHTML = '';
    state.participants.forEach((p, i) => {
      const row = document.createElement('div');
      row.className = 'participant-row';
      row.innerHTML = `
        <input type="text" value="${p.name}" placeholder="${state.mode === 'teams' ? 'שם קבוצה' : 'שם שחקן'}" data-id="${p.id}" />
        <button class="btn-delete" data-id="${p.id}" ${state.participants.length <= 2 ? 'disabled' : ''} aria-label="מחק">✕</button>
      `;
      els.participantsList.appendChild(row);
    });

    els.participantsList.querySelectorAll('input').forEach(input => {
      input.addEventListener('input', (e) => {
        const p = state.participants.find(p => p.id === e.target.dataset.id);
        if (p) p.name = e.target.value;
      });
    });
    els.participantsList.querySelectorAll('.btn-delete').forEach(btn => {
      btn.addEventListener('click', (e) => {
        if (state.participants.length <= 2) return;
        sounds.pop();
        state.participants = state.participants.filter(p => p.id !== e.target.dataset.id);
        renderParticipantsList();
        updateAddButtonText();
      });
    });
  }

  function updateAddButtonText() {
    els.btnAddParticipant.textContent = `+ הוסף ${state.mode === 'teams' ? 'קבוצה' : 'שחקן'}`;
  }

  function renderCard(card) {
    els.cardWord.textContent = card.word;
    els.cardForbidden.innerHTML = card.forbidden.map(w => `<li>${w}</li>`).join('');
  }

  function renderLeaderboard(isFinal) {
    const sorted = [...state.participants].sort((a, b) => (state.scores[b.id] || 0) - (state.scores[a.id] || 0));
    els.summaryLeaderboard.innerHTML = '';
    sorted.forEach((p, i) => {
      const item = document.createElement('div');
      item.className = 'leaderboard-item';
      let rankClass = 'rank-other';
      let rankText = `${i + 1}.`;
      if (i === 0) { rankClass = 'rank-1'; rankText = '1'; }
      else if (i === 1) { rankClass = 'rank-2'; rankText = '2'; }
      else if (i === 2) { rankClass = 'rank-3'; rankText = '3'; }
      item.innerHTML = `
        <span class="rank-badge ${rankClass}">${rankText}</span>
        <span class="player-name">${p.name}</span>
        <span class="player-score">${state.scores[p.id] || 0} נק׳</span>
      `;
      els.summaryLeaderboard.appendChild(item);
    });
  }

  function initGame() {
    state.currentRound = 1;
    state.currentTurnIndex = 0;
    state.scores = {};
    state.participants.forEach(p => state.scores[p.id] = 0);
    state.usedCardIndices.clear();
  }

  function handleCardAction(action) {
    if (action === 'success') {
      sounds.success();
      state.turnScore++;
      els.playTurnScore.textContent = `+${state.turnScore}`;
      animateCardExit('right', () => {
        state.currentCard = getNextCard();
        renderCard(state.currentCard);
      });
    } else {
      sounds.taboo();
      state.turnScore = Math.max(0, state.turnScore - 1);
      els.playTurnScore.textContent = state.turnScore > 0 ? `+${state.turnScore}` : '0';
      animateCardShake();
      setTimeout(() => {
        animateCardExit('left', () => {
          state.currentCard = getNextCard();
          renderCard(state.currentCard);
        });
      }, 400);
    }
  }

  function endTurn() {
    stopTimer();
    const current = state.participants[state.currentTurnIndex];
    state.scores[current.id] = (state.scores[current.id] || 0) + state.turnScore;
    showScreen('summary');
    setupSummary();
  }

  function advanceTurn() {
    const isLastTurnOfRound = state.currentTurnIndex === state.participants.length - 1;

    if (isLastTurnOfRound) {
      state.currentRound++;
      state.currentTurnIndex = 0;
    } else {
      state.currentTurnIndex++;
    }

    showScreen('ready');
    setupReady();
  }

  function resetGame() {
    stopTimer();
    state.usedCardIndices.clear();
    showScreen('welcome');
    setupWelcome();
  }

  // ============================================
  // EVENT BINDING (once at startup)
  // ============================================
  function bindEvents() {
    // Welcome
    els.btnStart.addEventListener('click', () => {
      sounds.pop();
      showScreen('mode');
      setupMode();
    });
    els.btnRules.addEventListener('click', () => {
      sounds.modalOpen();
      els.rulesModal.setAttribute('open', '');
    });
    els.rulesModal.addEventListener('click', (e) => {
      if (e.target === els.rulesModal) {
        sounds.modalClose();
        els.rulesModal.removeAttribute('open');
      }
    });

    // Mode
    els.modeCards.forEach(card => {
      card.addEventListener('click', () => {
        sounds.pop();
        els.modeCards.forEach(c => c.classList.remove('selected'));
        card.classList.add('selected');
        state.mode = card.dataset.mode;
        setupSettings();
        showScreen('settings');
      });
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          card.click();
        }
      });
    });
    els.btnModeNext.addEventListener('click', () => {
      const selectedCard = document.querySelector('.mode-card.selected');
      if (!selectedCard) return;
      sounds.pop();
      state.mode = selectedCard.dataset.mode;
      setupSettings();
      showScreen('settings');
    });
    els.btnBackWelcome.addEventListener('click', () => {
      sounds.pop();
      showScreen('welcome');
      setupWelcome();
    });

    // Settings
    els.btnAddParticipant.addEventListener('click', () => {
      sounds.pop();
      state.participants.push({ id: generateId(), name: '' });
      renderParticipantsList();
      updateAddButtonText();
    });

    els.btnRoundsMinus.addEventListener('click', () => {
      if (state.rounds > 1) { state.rounds--; sounds.click(); els.roundsValue.textContent = state.rounds; }
    });
    els.btnRoundsPlus.addEventListener('click', () => {
      if (state.rounds < 10) { state.rounds++; sounds.click(); els.roundsValue.textContent = state.rounds; }
    });
    els.btnDurationMinus.addEventListener('click', () => {
      if (state.turnDuration > 15) { state.turnDuration -= 15; sounds.click(); els.durationValue.textContent = formatTime(state.turnDuration); }
    });
    els.btnDurationPlus.addEventListener('click', () => {
      if (state.turnDuration < 180) { state.turnDuration += 15; sounds.click(); els.durationValue.textContent = formatTime(state.turnDuration); }
    });

    els.btnStartGame.addEventListener('click', () => {
      const emptyNames = state.participants.some(p => !p.name.trim());
      if (emptyNames) {
        sounds.taboo();
        alert('נא למלא שמות לכל המשתתפים');
        return;
      }
      sounds.pop();
      initGame();
      showScreen('raffle');
      setupRaffle();
      runRaffle();
    });

    els.btnBackMode.addEventListener('click', () => {
      sounds.pop();
      showScreen('mode');
      setupMode();
    });

    // Raffle
    els.btnRaffleContinue.addEventListener('click', () => {
      sounds.pop();
      showScreen('ready');
      setupReady();
    });
    els.btnBackSettings.addEventListener('click', () => {
      sounds.pop();
      showScreen('settings');
      setupSettings();
    });

    // Ready
    els.btnRevealCard.addEventListener('click', () => {
      sounds.pop();
      showScreen('play');
      setupPlay();
    });
    els.btnBackRaffle.addEventListener('click', () => {
      sounds.pop();
      showScreen('raffle');
      setupRaffle();
    });

    // Play
    els.btnSuccess.addEventListener('click', () => handleCardAction('success'));
    els.btnTaboo.addEventListener('click', () => handleCardAction('taboo'));

    // Summary
    els.btnNextTurn.addEventListener('click', () => {
      sounds.pop();
      advanceTurn();
    });
    els.btnNewGame.addEventListener('click', () => {
      sounds.pop();
      resetGame();
    });
    els.btnBackReady.addEventListener('click', () => {
      sounds.pop();
      showScreen('ready');
      setupReady();
    });

    // Mute
    els.btnMute.addEventListener('click', () => {
      state.muted = !state.muted;
      els.btnMute.classList.toggle('muted', state.muted);
      sounds.click();
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if (e.key === 'm') {
        els.btnMute.click();
      }
    });

    // Prevent zoom on double tap for buttons
    document.addEventListener('dblclick', e => e.preventDefault(), { passive: false });
  }

  // ============================================
  // DATA LOADING
  // ============================================
  async function loadCards() {
    try {
      const res = await fetch('data.json');
      const data = await res.json();
      state.cards = data.cards || data;
      console.log(`Loaded ${state.cards.length} cards`);
    } catch (e) {
      console.error('Failed to load cards:', e);
      state.cards = [
        { word: "פלאפל", forbidden: ["כדור", "פיתה", "טחינה", "רחוב"] },
        { word: "תל אביב", forbidden: ["עיר", "חוף", "מרכז", "לילה"] },
        { word: "צה״ל", forbidden: ["צבא", "חייל", "מדים", "שירות"] }
      ];
    }
  }

  // ============================================
  // INITIALIZATION
  // ============================================
  async function init() {
    cacheElements();
    await loadCards();
    bindEvents();
    setupWelcome();

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => {});
    }
  }

  init();
})();