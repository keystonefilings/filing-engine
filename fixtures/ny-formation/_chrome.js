// Replica helper: the two page shells of the NY DOS On-Line Filing System, as the recording of
// 2026-12-01 showed them (docs/walks/ny-dos-2026-12-01.md). Both share one sign-in and one session.
//  - ecorp (the service company's home, Drawdown Deposit, Replenishment Status): a menu bar whose
//    entries are APEX menu items: Home ▾ (Copy Request, Document Authentication), Replenish DD
//    Account, Retrieve Images, Service Company Administration ▾; then User ID, Change Password, Log Out.
//  - efiling (the formation wizard: filing selection, name, long form, Preview, Payment Information,
//    Confirmation): a menu bar with only Home ▾; then Change Password, Logout. No Replenish DD Account.
// Test data only; not affiliated with NY DOS.
var NYC = {
  style: function () {
    document.write('<style>.mi{position:relative;display:inline-block}.mi .sub{display:none;position:absolute;left:0;top:100%;background:#fff;border:1px solid #999;padding:4px;white-space:nowrap;z-index:5}'
      + '.mi:hover .sub{display:block}.sub a{display:block}#busy{position:fixed;left:0;top:0;width:100%;height:100%;background:rgba(120,120,120,.5)}'
      + '#busy span{position:absolute;left:50%;top:50%;width:40px;height:40px;border:6px solid #fff;border-top-color:#066;border-radius:50%}</style>');
  },
  head: function () {
    document.write('<p>Replica of the NY Department of State On-Line Filing System for engine tests, laid out as docs/portal-maps/ny-dos-corporations.md and the recording of 2026-12-01 describe it. Not affiliated with NY DOS.</p>'
      + '<div>Department of State · Form a Corporation or Business ▸ Division of Corporations On-Line Filing System</div>');
  },
  homeMenu: function (href) {
    return '<span class="mi"><a role="menuitem" aria-haspopup="true" href="' + href + '">Home</a> ▾<span class="sub" role="menu">'
      + '<a role="menuitem" href="#">Copy Request</a><a role="menuitem" href="#">Document Authentication</a></span></span>';
  },
  ecorp: function () {
    NYC.style(); NYC.head();
    document.write('<nav role="menubar">' + NYC.homeMenu("home.html")
      + ' · <a role="menuitem" href="replenish.html">Replenish DD Account</a> · <a role="menuitem" href="#">Retrieve Images</a>'
      + ' · <span class="mi"><a role="menuitem" aria-haspopup="true" href="#">Service Company Administration</a> ▾<span class="sub" role="menu"><a role="menuitem" href="#">Manage Settings</a></span></span></nav>'
      + '<div>User ID: KF01 · <a href="#">Change Password</a> · <a href="#">Log Out</a></div>');
  },
  efiling: function () {
    NYC.style(); NYC.head();
    // Where Home leads from these pages, and what its drop-down holds, were not seen: the wizard's
    // first page and the ecorp page's two items stand in. Neither offers the deposit page.
    document.write('<nav role="menubar">' + NYC.homeMenu("selection.html") + '</nav>'
      + '<div><a href="#">Change Password</a> · <a href="#">Logout</a></div>');
  },
};
