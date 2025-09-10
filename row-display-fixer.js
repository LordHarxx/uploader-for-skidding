(() => {
    const STYLE_ID = 'row-flex-fix-style';
      if (!document.getElementById(STYLE_ID)) {
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = `
          .web-blox-css-tss-1netyec-TableRow-root-tableRow {
            display: flex;
          }
        `;
      document.head.appendChild(style);
    }

    const STYLE_ID2 = 'web-blox-css-mui-1wbz3t9';
      if (!document.getElementById(STYLE_ID2)) {
        const style2 = document.createElement('style');
        style2.id = STYLE_ID2;
        style2.textContent = `
          .web-blox-css-mui-1wbz3t9 {
            display: flex;
            width: 100%;
            justify-content: center;
            align-items: center;
          }
        `;
        document.head.appendChild(style2);
      }

      const STYLE_ID3 = 'web-blox-css-mui-1k00efg-Typography-body2';
      if (!document.getElementById(STYLE_ID3)) {
        const style3 = document.createElement('style');
        style3.id = STYLE_ID3;
        style3.textContent = `
          .web-blox-css-mui-1k00efg-Typography-body2 {
            display: flex;
            flex-direction: column;
          }
        `;
        document.head.appendChild(style3);
      }

      const STYLE_ID4 = 'web-blox-css-mui-1yxg7hz';
      if (!document.getElementById(STYLE_ID4)) {
        const style4 = document.createElement('style');
        style4.id = STYLE_ID4;
        style4.textContent = `
          .web-blox-css-mui-1yxg7hz {
            display: flex;
            width: 100%;
            justify-content: center;
          }
        `;
        document.head.appendChild(style4);
      }

      const STYLE_ID5 = 'web-blox-css-mui-11c4vf5-Typography-body2';
      if (!document.getElementById(STYLE_ID5)) {
        const style5 = document.createElement('style');
        style5.id = STYLE_ID5;
        style5.textContent = `
          .web-blox-css-mui-11c4vf5-Typography-body2 {
            display: flex;
            order: 2;
            border-bottom: 1px solid rgb(215, 215, 215);
            align-items: center;
          }
        `;
        document.head.appendChild(style5);
      }

    function hookSpa() {
      ['pushState','replaceState'].forEach(method => {
        const original = history[method];
        history[method] = function(...args) {
          const ret = original.apply(this, args);
          window.dispatchEvent(new Event('locationchange'));
          return ret;
        };
      });
      window.addEventListener('popstate', () => window.dispatchEvent(new Event('locationchange')));
    }
  
    hookSpa();
  })();
  