// Used when no official provider is configured. It returns nothing: without a token, every
// price in the panel comes from the browser extension, i.e. from pages the user opened.
module.exports = {
  id: 'none',
  label: 'No price provider (extension only)',
  isActive: () => false,
  async getPrices() {
    return [];
  },
};
