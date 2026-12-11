(function () {
    'use strict';

    const form = document.getElementById('searchForm');
    const input = document.getElementById('searchInput');
    const resultsEl = document.getElementById('searchResults');

    if (!form || !input || !resultsEl) {
        return;
    }

    // Inject self-contained styles for the search results dropdown so both
    // indexorg.html and index2.html render results cleanly.
    if (!document.getElementById('aph-old-portal-search-styles')) {
        const style = document.createElement('style');
        style.id = 'aph-old-portal-search-styles';
        style.textContent = `
            .search-container {
                position: relative;
                z-index: 50;
                width: 100%;
                max-width: 650px;
                margin: 0 auto;
            }
            #searchResults.results-container {
                display: none;
                position: absolute;
                top: calc(100% + 10px);
                left: 0;
                right: 0;
                max-height: 380px;
                overflow-y: auto;
                background: #ffffff;
                color: #1e293b;
                border-radius: 16px;
                box-shadow: 0 18px 45px rgba(15, 23, 42, 0.24);
                border: 1px solid rgba(148, 163, 184, 0.28);
                padding: 12px;
                text-align: left;
                z-index: 999;
            }
            #searchResults.results-container.active {
                display: block;
            }
            .aph-search-status {
                padding: 10px 12px;
                font-size: 14px;
                color: #475569;
            }
            .aph-search-answer {
                padding: 10px 12px;
                margin-bottom: 10px;
                background: #f8fafc;
                border-left: 3px solid #ff589b;
                border-radius: 8px;
                font-size: 13.5px;
                line-height: 1.5;
                color: #334155;
                white-space: pre-line;
            }
            .aph-search-list {
                list-style: none;
                margin: 0;
                padding: 0;
                display: flex;
                flex-direction: column;
                gap: 6px;
            }
            .aph-search-item a {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 10px;
                padding: 10px 12px;
                border-radius: 10px;
                text-decoration: none;
                color: #0f172a;
                background: #ffffff;
                border: 1px solid #e2e8f0;
                transition: background 0.15s ease, border-color 0.15s ease;
            }
            .aph-search-item a:hover {
                background: #fff1f6;
                border-color: #ff589b;
            }
            .aph-search-title {
                font-size: 14px;
                font-weight: 600;
                color: #0f172a;
                word-break: break-word;
            }
            .aph-search-meta {
                display: flex;
                align-items: center;
                gap: 6px;
                flex-shrink: 0;
            }
            .aph-search-badge {
                font-size: 11px;
                font-weight: 600;
                padding: 2px 8px;
                border-radius: 999px;
                background: #f1f5f9;
                color: #475569;
                white-space: nowrap;
            }
        `;
        document.head.appendChild(style);
    }

    let debounceTimer = null;
    let activeController = null;
    let cachedAllFiles = null;

    function escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function formatSimpleMarkdown(text) {
        return escapeHtml(text)
            .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
            .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer" style="color:#db2777;text-decoration:underline;">$1</a>');
    }

    function showStatus(msg) {
        resultsEl.innerHTML = '<div class="aph-search-status">' + escapeHtml(msg) + '</div>';
        resultsEl.classList.add('active');
    }

    function hideResults() {
        resultsEl.classList.remove('active');
        resultsEl.innerHTML = '';
    }

    function renderResults(data, query) {
        const links = Array.isArray(data && data.links) ? data.links : [];
        const answer = data && typeof data.answer === 'string' ? data.answer.trim() : '';

        if (!links.length && !answer) {
            showStatus('No matching documents found for "' + query + '".');
            return;
        }

        let html = '';
        if (answer) {
            html += '<div class="aph-search-answer">' + formatSimpleMarkdown(answer) + '</div>';
        }
        if (links.length) {
            html += '<ul class="aph-search-list">';
            for (const item of links) {
                const title = item.title || item.name || 'Document';
                const url = item.url || '#';
                const badge = item.badge || item.category || '';
                html += '<li class="aph-search-item">' +
                    '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer">' +
                    '<span class="aph-search-title">' + escapeHtml(title) + '</span>' +
                    (badge ? '<span class="aph-search-meta"><span class="aph-search-badge">' + escapeHtml(badge) + '</span></span>' : '') +
                    '</a>' +
                    '</li>';
            }
            html += '</ul>';
        }

        resultsEl.innerHTML = html;
        resultsEl.classList.add('active');
    }

    async function fallbackAllFilesSearch(query) {
        if (!cachedAllFiles) {
            const resp = await fetch('./allfiles.json');
            if (!resp.ok) {
                throw new Error('Failed to load document list');
            }
            cachedAllFiles = await resp.json();
        }
        const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
        const matches = (Array.isArray(cachedAllFiles) ? cachedAllFiles : [])
            .filter((filePath) => {
                const lower = String(filePath).toLowerCase();
                return terms.every((t) => lower.includes(t));
            })
            .slice(0, 20)
            .map((filePath) => {
                const name = String(filePath).split('/').pop().replace(/\.pdf$/i, '');
                const url = /^https?:\/\//i.test(filePath)
                    ? filePath
                    : '/files/' + encodeURIComponent(String(filePath).split('/').pop());
                return { title: name, url: url, badge: 'PDF' };
            });

        renderResults({ links: matches }, query);
    }

    async function performSearch(rawQuery) {
        const query = (rawQuery || '').trim();
        if (!query) {
            hideResults();
            return;
        }

        if (activeController) {
            activeController.abort();
        }
        activeController = new AbortController();

        showStatus('Searching documents...');

        try {
            const resp = await fetch('/api/search?q=' + encodeURIComponent(query), {
                method: 'GET',
                headers: { 'Accept': 'application/json' },
                signal: activeController.signal
            });
            if (!resp.ok) {
                throw new Error('Search API returned ' + resp.status);
            }
            const data = await resp.json();
            renderResults(data, query);
        } catch (err) {
            if (err && err.name === 'AbortError') {
                return;
            }
            try {
                await fallbackAllFilesSearch(query);
            } catch (_fallbackErr) {
                showStatus('Search is currently unavailable. Please try again.');
            }
        }
    }

    form.addEventListener('submit', function (e) {
        e.preventDefault();
        clearTimeout(debounceTimer);
        performSearch(input.value);
    });

    input.addEventListener('input', function () {
        const val = input.value.trim();
        clearTimeout(debounceTimer);
        if (!val) {
            hideResults();
            return;
        }
        if (val.length < 2) {
            return;
        }
        debounceTimer = setTimeout(function () {
            performSearch(val);
        }, 280);
    });

    document.addEventListener('click', function (e) {
        if (!form.contains(e.target) && !resultsEl.contains(e.target)) {
            hideResults();
        }
    });

    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
            hideResults();
        }
    });
})();

