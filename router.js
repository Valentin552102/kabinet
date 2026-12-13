/* Переключение разделов по адресу страницы:
   #/ — дела на день, #/calendar — календарь, #/agreements — соглашения, #/requisites — реквизиты.
   Каждый раздел слушает событие 'route' и сам перерисовывается, когда его открыли. Подключается последним. */
(() => {
  'use strict';
  const VIEWS = { planner: 'plannerView', calendar: 'calendarView', agreements: 'agreementsView', requisites: 'requisitesView' };

  const viewOf = hash =>
    hash.startsWith('#/calendar') ? 'calendar'
    : hash.startsWith('#/agreements') ? 'agreements'
    : hash.startsWith('#/requisites') ? 'requisites'
    : 'planner';

  function route() {
    const hash = location.hash || '#/';
    const view = viewOf(hash);
    document.body.dataset.view = view;
    for (const [v, id] of Object.entries(VIEWS)) {
      const node = document.getElementById(id);
      if (node) node.hidden = v !== view;
    }
    document.querySelectorAll('.sections__link').forEach(a => {
      if (a.dataset.view === view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    window.dispatchEvent(new CustomEvent('route', { detail: { view, hash } }));
    window.scrollTo({ top: 0 });
  }

  window.addEventListener('hashchange', route);
  route();
})();
