// Landing page interactions
(function () {
  const toggle = document.getElementById('menuToggle');
  const links = document.getElementById('navLinks');
  toggle.addEventListener('click', () => links.classList.toggle('open'));
  links.querySelectorAll('a').forEach(a => a.addEventListener('click', () => links.classList.remove('open')));

  document.querySelectorAll('.faq-q').forEach(q => {
    q.addEventListener('click', () => q.parentElement.classList.toggle('open'));
  });

  document.querySelectorAll('[data-billing]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-billing]').forEach(b => b.classList.toggle('active', b === btn));
      const period = btn.dataset.billing;
      document.querySelectorAll('[data-monthly]').forEach(el => {
        el.textContent = '$' + el.dataset[period];
      });
    });
  });

  document.getElementById('year').textContent = new Date().getFullYear();
})();
