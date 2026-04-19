/**
 * Browser-side ATS detection.
 * Run via browser_evaluate — returns the ATS type string.
 */
(function detectATS() {
  const url = window.location.href;
  const host = window.location.hostname;
  const title = document.title.toLowerCase();

  if (host.includes('avature.net') || url.includes('avature.net')) return 'avature';
  if (host.includes('greenhouse.io') || host.includes('boards.greenhouse.io')) return 'greenhouse';
  if (host.includes('myworkdayjobs.com') || host.includes('workday.com')) return 'workday';
  if (host.includes('jobs.lever.co') || host.includes('lever.co')) return 'lever';
  if (host.includes('jobvite.com')) return 'jobvite';
  if (host.includes('smartrecruiters.com')) return 'smartrecruiters';
  if (host.includes('bamboohr.com')) return 'bamboohr';
  if (host.includes('ashbyhq.com') || host.includes('jobs.ashbyhq.com')) return 'ashby';
  if (host.includes('icims.com')) return 'icims';
  if (host.includes('teamtailor')) return 'teamtailor';
  if (host.includes('linkedin.com/jobs')) return 'linkedin';
  if (host.includes('indeed.com')) return 'indeed';

  // DOM-based fallbacks
  if (document.querySelector('[data-qa="greenhouse-form"]') || document.querySelector('#application-form')) return 'greenhouse';
  if (document.querySelector('.workday-form') || document.querySelector('[data-automation-id]')) return 'workday';
  if (document.querySelector('.application-form[class*="lever"]')) return 'lever';

  return 'unknown';
})();
