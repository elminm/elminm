// Builds the GitHub stats and top-languages cards for the profile README from GitHub's own API, so the README no
// longer depends on the public github-readme-stats instance (rate-limited, often "Could not fetch total commits").
// Usage: STATS_TOKEN=… (or GITHUB_TOKEN=…) node scripts/stats.mjs <login> <out-dir>
// STATS_TOKEN is the owner's read-only token: with it the cards include private repositories (counts and languages
// only, never names); with the workflow's GITHUB_TOKEN they show public data.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [login = "elminm", outDir = "dist"] = process.argv.slice(2);
let token = process.env.STATS_TOKEN || process.env.GITHUB_TOKEN;
if (!token) throw new Error("STATS_TOKEN or GITHUB_TOKEN is required");

async function gql(query, variables = {}) {
  let res = await post(query, variables);
  // an expired or revoked STATS_TOKEN: fall back to the workflow token (public data) instead of failing
  if (res.status === 401 && process.env.STATS_TOKEN && process.env.GITHUB_TOKEN && token !== process.env.GITHUB_TOKEN) {
    console.warn("STATS_TOKEN was rejected; using GITHUB_TOKEN (public data only)");
    token = process.env.GITHUB_TOKEN;
    res = await post(query, variables);
  }
  const body = await res.json();
  if (!res.ok || body.errors) throw new Error(JSON.stringify(body.errors ?? body));
  return body.data;
}

function post(query, variables) {
  return fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json", "User-Agent": "profile-stats" },
    body: JSON.stringify({ query, variables }),
  });
}

const { user } = await gql(
  `query($login: String!) {
    user(login: $login) {
      id
      pullRequests { totalCount }
      repositoriesContributedTo(contributionTypes: [COMMIT, PULL_REQUEST, REPOSITORY]) { totalCount }
      contributionsCollection { contributionYears }
    }
  }`,
  { login },
);

// every owned repository the token can see (private ones too with STATS_TOKEN), page by page
const repos = [];
for (let after = null; ;) {
  const { user: page } = await gql(
    `query($login: String!, $id: ID!, $after: String) {
      user(login: $login) {
        repositories(ownerAffiliations: OWNER, isFork: false, first: 50, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes {
            isPrivate stargazerCount
            languages(first: 10, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name color } } }
            defaultBranchRef { target { ... on Commit { history(author: { id: $id }) { totalCount } } } }
          }
        }
      }
    }`,
    { login, id: user.id, after },
  );
  repos.push(...page.repositories.nodes);
  if (!page.repositories.pageInfo.hasNextPage) break;
  after = page.repositories.pageInfo.endCursor;
}
const privateRepos = repos.filter((r) => r.isPrivate).length;

const years = user.contributionsCollection.contributionYears;
const perYear = await gql(
  `query($login: String!) { user(login: $login) { ${years
    .map((y) => `y${y}: contributionsCollection(from: "${y}-01-01T00:00:00Z", to: "${y}-12-31T23:59:59Z") {
        totalCommitContributions contributionCalendar { totalContributions } }`)
    .join("\n")} } }`,
  { login },
);
const yearly = Object.values(perYear.user);
const thisYear = perYear.user[`y${Math.max(...years)}`];
// GitHub's contribution counts hide most private commits even from the owner, so commits are also counted on each
// repository's default branch, and the larger of the two is shown
const branchCommits = repos.reduce((s, r) => s + (r.defaultBranchRef?.target?.history?.totalCount ?? 0), 0);
const stats = {
  stars: repos.reduce((s, r) => s + r.stargazerCount, 0),
  commits: Math.max(branchCommits, yearly.reduce((s, y) => s + y.totalCommitContributions, 0)),
  contributions: yearly.reduce((s, y) => s + y.contributionCalendar.totalContributions, 0),
  thisYear: thisYear?.contributionCalendar.totalContributions ?? 0,
  repos: repos.length,
  privateRepos,
  prs: user.pullRequests.totalCount,
  contributedTo: user.repositoriesContributedTo.totalCount,
};

const sizes = new Map();
for (const repo of repos)
  for (const { size, node } of repo.languages.edges) {
    const cur = sizes.get(node.name) ?? { size: 0, color: node.color ?? "#858585" };
    cur.size += size;
    sizes.set(node.name, cur);
  }
const total = [...sizes.values()].reduce((s, l) => s + l.size, 0) || 1;
const langs = [...sizes.entries()]
  .map(([name, l]) => ({ name, color: l.color, pct: (l.size / total) * 100 }))
  .sort((a, b) => b.pct - a.pct)
  .slice(0, 6);

// tokyonight, as the cards were before
const T = { bg: "#1a1b27", title: "#70a5fd", text: "#38bdae", icon: "#7c5cff", track: "#2b2d42" };
const FONT = "'Segoe UI', Ubuntu, 'Helvetica Neue', Sans-Serif";
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fmt = (n) => (n >= 10000 ? `${(n / 1000).toFixed(1)}k` : n.toLocaleString("en-US"));

const ICONS = {
  star: "M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.751.751 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Z",
  commit: "M1.643 3.143 .427 1.927A.25.25 0 0 0 0 2.104V5.75c0 .138.112.25.25.25h3.646a.25.25 0 0 0 .177-.427L2.715 4.215a6.5 6.5 0 1 1-1.18 4.458.75.75 0 1 0-1.493.154 8.001 8.001 0 1 0 1.6-5.684ZM7.75 4a.75.75 0 0 1 .75.75v2.992l2.028.812a.75.75 0 0 1-.557 1.392l-2.5-1A.751.751 0 0 1 7 8.25v-3.5A.75.75 0 0 1 7.75 4Z",
  activity: "M1.5 1.75V13.5h13.75a.75.75 0 0 1 0 1.5H.75a.75.75 0 0 1-.75-.75V1.75a.75.75 0 0 1 1.5 0Zm14.28 2.53-5.25 5.25a.75.75 0 0 1-1.06 0L7 7.06 4.28 9.78a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042l3.25-3.25a.75.75 0 0 1 1.06 0L10 7.94l4.72-4.72a.751.751 0 0 1 1.042.018.751.751 0 0 1 .018 1.042Z",
  pr: "M1.5 3.25a2.25 2.25 0 1 1 3 2.122v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 1.5 3.25Zm5.677-.177L9.573.677A.25.25 0 0 1 10 .854V2.5h1A2.5 2.5 0 0 1 13.5 5v5.628a2.251 2.251 0 1 1-1.5 0V5a1 1 0 0 0-1-1h-1v1.646a.25.25 0 0 1-.427.177L7.177 3.427a.25.25 0 0 1 0-.354Z",
  repo: "M2 2.5A2.5 2.5 0 0 1 4.5 0h8.75a.75.75 0 0 1 .75.75v12.5a.75.75 0 0 1-.75.75h-2.5a.75.75 0 0 1 0-1.5h1.75v-2h-8a1 1 0 0 0-.714 1.7.75.75 0 1 1-1.072 1.05A2.495 2.495 0 0 1 2 11.5Zm10.5-1h-8a1 1 0 0 0-1 1v6.708A2.486 2.486 0 0 1 4.5 9h8ZM5 12.25a.25.25 0 0 1 .25-.25h3.5a.25.25 0 0 1 .25.25v3.25a.25.25 0 0 1-.4.2l-1.45-1.087a.249.249 0 0 0-.3 0L5.4 15.7a.25.25 0 0 1-.4-.2Z",
};

function statsCard() {
  // rows that are still zero are left out, so the card never shows empty numbers
  const rows = [
    ["activity", "Total Contributions", stats.contributions],
    ["activity", `Contributions in ${Math.max(...years)}`, stats.thisYear],
    ["commit", privateRepos ? "Total Commits" : "Public Commits", stats.commits],
    ["pr", "Pull Requests", stats.prs],
    ["repo", privateRepos ? "Repositories" : "Public Repositories", stats.repos, privateRepos ? `${fmt(stats.repos)} (${privateRepos} private)` : undefined],
    ["star", "Stars Earned", stats.stars],
    ["repo", "Contributed to", stats.contributedTo],
  ].filter(([, , value]) => value > 0);
  const height = 70 + rows.length * 25 + 10;
  const body = rows
    .map(([icon, label, value, shown], i) => `
    <g transform="translate(25, ${70 + i * 25})">
      <svg viewBox="0 0 16 16" width="16" height="16" fill="${T.icon}"><path d="${ICONS[icon]}"/></svg>
      <text x="25" y="12.5" fill="${T.text}" font-weight="600" font-size="14">${esc(label)}:</text>
      <text x="230" y="12.5" fill="${T.text}" font-weight="700" font-size="14">${esc(shown ?? fmt(value))}</text>
    </g>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="${height}" viewBox="0 0 400 ${height}" font-family="${FONT}" role="img" aria-label="GitHub stats">
  <rect width="400" height="${height}" rx="6" fill="${T.bg}"/>
  <text x="25" y="40" fill="${T.title}" font-weight="600" font-size="18">${esc(login)}'s GitHub Stats</text>${body}
</svg>`;
}

function langsCard() {
  const barW = 300;
  let x = 0;
  const bar = langs
    .map((l) => { const w = (l.pct / 100) * barW; const r = `<rect x="${x.toFixed(2)}" y="0" width="${Math.max(0, w).toFixed(2)}" height="8" fill="${l.color}"/>`; x += w; return r; })
    .join("");
  const items = langs
    .map((l, i) => `
    <g transform="translate(${i % 2 ? 175 : 0}, ${30 + Math.floor(i / 2) * 25})">
      <circle cx="5" cy="6" r="5" fill="${l.color}"/>
      <text x="15" y="10" fill="${T.text}" font-weight="500" font-size="12">${esc(l.name)} ${l.pct.toFixed(2)}%</text>
    </g>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="350" height="${55 + 30 + Math.ceil(langs.length / 2) * 25}" viewBox="0 0 350 ${55 + 30 + Math.ceil(langs.length / 2) * 25}" font-family="${FONT}" role="img" aria-label="Most used languages">
  <rect width="350" height="100%" rx="6" fill="${T.bg}"/>
  <text x="25" y="40" fill="${T.title}" font-weight="600" font-size="18">Most Used Languages</text>
  <g transform="translate(25, 55)">
    <clipPath id="bar"><rect width="${barW}" height="8" rx="4"/></clipPath>
    <rect width="${barW}" height="8" rx="4" fill="${T.track}"/>
    <g clip-path="url(#bar)">${bar}</g>${items}
  </g>
</svg>`;
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "stats.svg"), statsCard());
writeFileSync(join(outDir, "top-langs.svg"), langsCard());
console.log(JSON.stringify({ ...stats, branchCommits, langs: langs.map((l) => `${l.name} ${l.pct.toFixed(1)}%`) }));
