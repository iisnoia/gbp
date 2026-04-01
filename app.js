'use strict';

const fs = require('fs');
const path = require('path');
const inquirer = require('inquirer');
const chalk = require('chalk');

const DB_FILE = path.join(__dirname, 'data.json');

// --- Persistance JSON ---
function loadData() {
  if (!fs.existsSync(DB_FILE)) {
    return { transactions: [], budgets: [] };
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

function saveData(data) {
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
}

// --- Helpers ---
function formatMoney(amount) {
  return chalk.bold(`${amount.toFixed(2)} €`);
}

function formatDate(dateStr) {
  return new Date(dateStr).toLocaleDateString('fr-FR');
}

function getSolde(transactions) {
  return transactions.reduce((sum, t) => {
    return sum + (t.type === 'revenu' ? t.montant : -t.montant);
  }, 0);
}

function printHeader(title) {
  console.log('\n' + chalk.bgBlue.white.bold(` ★ GBP — ${title} `) + '\n');
}

// --- Afficher le tableau de bord ---
function afficherTableauDeBord() {
  const data = loadData();
  const solde = getSolde(data.transactions);
  const revenus = data.transactions
    .filter(t => t.type === 'revenu')
    .reduce((s, t) => s + t.montant, 0);
  const depenses = data.transactions
    .filter(t => t.type === 'depense')
    .reduce((s, t) => s + t.montant, 0);

  printHeader('Tableau de bord');
  console.log(chalk.green(`  Revenus totaux  : ${formatMoney(revenus)}`));
  console.log(chalk.red(`  Dépenses totales: ${formatMoney(depenses)}`));
  const couleurSolde = solde >= 0 ? chalk.cyan : chalk.red;
  console.log(couleurSolde(`  Solde actuel    : ${formatMoney(solde)}`));
  console.log('');

  // Alertes budgets
  if (data.budgets.length > 0) {
    console.log(chalk.yellow('  Suivi des budgets:'));
    for (const budget of data.budgets) {
      const depenseCat = data.transactions
        .filter(t => t.type === 'depense' && t.categorie === budget.categorie)
        .reduce((s, t) => s + t.montant, 0);
      const pct = budget.limite > 0 ? (depenseCat / budget.limite) * 100 : 0;
      const bar = buildBar(pct);
      const couleur = pct >= 100 ? chalk.red : pct >= 80 ? chalk.yellow : chalk.green;
      console.log(`    ${budget.categorie.padEnd(16)} ${bar} ${couleur(pct.toFixed(0) + '%')} (${formatMoney(depenseCat)} / ${formatMoney(budget.limite)})`);
    }
    console.log('');
  }
}

function buildBar(pct) {
  const total = 20;
  const filled = Math.min(Math.round((pct / 100) * total), total);
  return '[' + '█'.repeat(filled) + '░'.repeat(total - filled) + ']';
}

// --- Ajouter une transaction ---
async function ajouterTransaction() {
  printHeader('Ajouter une transaction');
  const { type } = await inquirer.prompt([
    {
      type: 'list',
      name: 'type',
      message: 'Type de transaction :',
      choices: ['revenu', 'depense'],
    },
  ]);

  const categories =
    type === 'revenu'
      ? ['Salaire', 'Freelance', 'Investissement', 'Autre']
      : ['Logement', 'Alimentation', 'Transport', 'Santé', 'Loisirs', 'Abonnements', 'Autre'];

  const answers = await inquirer.prompt([
    {
      type: 'input',
      name: 'description',
      message: 'Description :',
      validate: v => v.trim() !== '' || 'La description est obligatoire',
    },
    {
      type: 'number',
      name: 'montant',
      message: 'Montant (€) :',
      validate: v => (v > 0) || 'Le montant doit être positif',
    },
    {
      type: 'list',
      name: 'categorie',
      message: 'Catégorie :',
      choices: categories,
    },
    {
      type: 'input',
      name: 'date',
      message: 'Date (YYYY-MM-DD, Entrée = aujourd\'hui) :',
      default: new Date().toISOString().slice(0, 10),
      validate: v => /^\d{4}-\d{2}-\d{2}$/.test(v) || 'Format invalide (YYYY-MM-DD)',
    },
  ]);

  const data = loadData();
  data.transactions.push({
    id: Date.now(),
    type,
    description: answers.description.trim(),
    montant: answers.montant,
    categorie: answers.categorie,
    date: answers.date,
  });
  saveData(data);
  console.log(chalk.green('\n  ✓ Transaction ajoutée avec succès.\n'));
}

// --- Lister les transactions ---
async function listerTransactions() {
  printHeader('Historique des transactions');
  const data = loadData();

  if (data.transactions.length === 0) {
    console.log(chalk.gray('  Aucune transaction enregistrée.\n'));
    return;
  }

  const { filtre } = await inquirer.prompt([
    {
      type: 'list',
      name: 'filtre',
      message: 'Afficher :',
      choices: ['Tout', 'Revenus seulement', 'Dépenses seulement'],
    },
  ]);

  let liste = [...data.transactions].sort((a, b) => b.date.localeCompare(a.date));
  if (filtre === 'Revenus seulement') liste = liste.filter(t => t.type === 'revenu');
  if (filtre === 'Dépenses seulement') liste = liste.filter(t => t.type === 'depense');

  console.log('');
  for (const t of liste) {
    const couleur = t.type === 'revenu' ? chalk.green : chalk.red;
    const signe = t.type === 'revenu' ? '+' : '-';
    console.log(
      `  ${chalk.gray(formatDate(t.date))}  ${t.description.padEnd(25)}  ${chalk.cyan(t.categorie.padEnd(14))}  ${couleur(signe + formatMoney(t.montant))}`
    );
  }
  console.log('');
}

// --- Supprimer une transaction ---
async function supprimerTransaction() {
  printHeader('Supprimer une transaction');
  const data = loadData();

  if (data.transactions.length === 0) {
    console.log(chalk.gray('  Aucune transaction à supprimer.\n'));
    return;
  }

  const choices = data.transactions
    .sort((a, b) => b.date.localeCompare(a.date))
    .map(t => ({
      name: `${formatDate(t.date)} | ${t.type === 'revenu' ? '+' : '-'}${t.montant.toFixed(2)}€ | ${t.description} (${t.categorie})`,
      value: t.id,
    }));

  const { id } = await inquirer.prompt([
    {
      type: 'list',
      name: 'id',
      message: 'Sélectionner la transaction à supprimer :',
      choices,
    },
  ]);

  const { confirm } = await inquirer.prompt([
    { type: 'confirm', name: 'confirm', message: 'Confirmer la suppression ?', default: false },
  ]);

  if (confirm) {
    data.transactions = data.transactions.filter(t => t.id !== id);
    saveData(data);
    console.log(chalk.green('\n  ✓ Transaction supprimée.\n'));
  } else {
    console.log(chalk.gray('\n  Annulé.\n'));
  }
}

// --- Gérer les budgets ---
async function gererBudgets() {
  printHeader('Gestion des budgets');
  const { action } = await inquirer.prompt([
    {
      type: 'list',
      name: 'action',
      message: 'Action :',
      choices: ['Définir / modifier un budget', 'Supprimer un budget', 'Voir tous les budgets'],
    },
  ]);

  const data = loadData();
  const categories = ['Logement', 'Alimentation', 'Transport', 'Santé', 'Loisirs', 'Abonnements', 'Autre'];

  if (action === 'Définir / modifier un budget') {
    const answers = await inquirer.prompt([
      { type: 'list', name: 'categorie', message: 'Catégorie :', choices: categories },
      { type: 'number', name: 'limite', message: 'Limite mensuelle (€) :', validate: v => v > 0 || 'Doit être positif' },
    ]);
    const existing = data.budgets.findIndex(b => b.categorie === answers.categorie);
    if (existing >= 0) {
      data.budgets[existing].limite = answers.limite;
    } else {
      data.budgets.push({ categorie: answers.categorie, limite: answers.limite });
    }
    saveData(data);
    console.log(chalk.green('\n  ✓ Budget enregistré.\n'));

  } else if (action === 'Supprimer un budget') {
    if (data.budgets.length === 0) {
      console.log(chalk.gray('\n  Aucun budget défini.\n'));
      return;
    }
    const { cat } = await inquirer.prompt([
      { type: 'list', name: 'cat', message: 'Budget à supprimer :', choices: data.budgets.map(b => b.categorie) },
    ]);
    data.budgets = data.budgets.filter(b => b.categorie !== cat);
    saveData(data);
    console.log(chalk.green('\n  ✓ Budget supprimé.\n'));

  } else {
    if (data.budgets.length === 0) {
      console.log(chalk.gray('\n  Aucun budget défini.\n'));
    } else {
      console.log('');
      for (const b of data.budgets) {
        console.log(`  ${b.categorie.padEnd(16)} → limite : ${formatMoney(b.limite)}`);
      }
      console.log('');
    }
  }
}

// --- Rapport par catégorie ---
function rapportCategories() {
  printHeader('Rapport par catégorie');
  const data = loadData();
  const depenses = data.transactions.filter(t => t.type === 'depense');

  if (depenses.length === 0) {
    console.log(chalk.gray('  Aucune dépense enregistrée.\n'));
    return;
  }

  const totaux = {};
  for (const t of depenses) {
    totaux[t.categorie] = (totaux[t.categorie] || 0) + t.montant;
  }
  const total = Object.values(totaux).reduce((s, v) => s + v, 0);

  const sorted = Object.entries(totaux).sort((a, b) => b[1] - a[1]);
  console.log('');
  for (const [cat, montant] of sorted) {
    const pct = (montant / total) * 100;
    const bar = buildBar(pct);
    console.log(`  ${cat.padEnd(16)} ${bar} ${chalk.yellow(pct.toFixed(1) + '%')}  ${formatMoney(montant)}`);
  }
  console.log(`\n  Total dépenses : ${formatMoney(total)}\n`);
}

// --- Menu principal ---
async function mainMenu() {
  console.clear();
  afficherTableauDeBord();

  const { choix } = await inquirer.prompt([
    {
      type: 'list',
      name: 'choix',
      message: 'Menu principal :',
      choices: [
        { name: '  Ajouter une transaction', value: 'ajouter' },
        { name: '  Voir l\'historique', value: 'historique' },
        { name: '  Supprimer une transaction', value: 'supprimer' },
        { name: '  Gérer les budgets', value: 'budgets' },
        { name: '  Rapport par catégorie', value: 'rapport' },
        new inquirer.Separator(),
        { name: '  Quitter', value: 'quitter' },
      ],
    },
  ]);

  switch (choix) {
    case 'ajouter':    await ajouterTransaction(); break;
    case 'historique': await listerTransactions(); break;
    case 'supprimer':  await supprimerTransaction(); break;
    case 'budgets':    await gererBudgets(); break;
    case 'rapport':    rapportCategories(); break;
    case 'quitter':
      console.log(chalk.blue('\n  Au revoir !\n'));
      process.exit(0);
  }

  await inquirer.prompt([{ type: 'input', name: '_', message: chalk.gray('Appuyer sur Entrée pour continuer...') }]);
  return mainMenu();
}

mainMenu().catch(err => {
  console.error(chalk.red('Erreur :'), err.message);
  process.exit(1);
});
