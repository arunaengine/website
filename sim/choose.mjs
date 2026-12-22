// Choices the walks make on several pages.

/** Picks an option of a labeled field: a select, or the searched list a bucket is chosen from. */
export async function choose(scope, page, label, option) {
  const list = scope.getByRole('group', { name: label, exact: true })
  const select = scope.getByRole('combobox', { name: label, exact: true })
  await list.or(select).first().waitFor()
  if (await list.count()) return list.first().getByRole('button', { name: option }).first().click()
  await select.first().click()
  await page.getByRole('option', { name: option }).first().click()
}

/** Opens "From copy" from the "..." menu of a new workflow. */
export async function fromCopy(page) {
  await page.getByRole('button', { name: 'More', exact: true }).first().click()
  await page.getByRole('menuitem', { name: 'From copy' }).click()
}

/** Starts a new workflow from one of the starts under "Build with the assistant". */
export async function startExample(page, sentence) {
  await page.getByRole('button', { name: 'Build with the assistant' }).click()
  await page.getByRole('menuitem', { name: sentence }).click()
}
