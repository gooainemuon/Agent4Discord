import {
  SlashCommandBuilder,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { REST, Routes } from 'discord.js';
import { handleInit } from './init.js';
import { handleResume } from './resume.js';
import { handleModel } from './model.js';
import { EFFORT_LEVELS, handleEffort } from './effort.js';
import { handleClose } from './close.js';
import { handleSkill } from './skill.js';
import { handleSh } from './sh.js';
import { handleBrowser } from './browser.js';
import { handlePermission as handlePermissionCmd } from './permission.js';
import { handleFork } from './fork.js';
import { handleHandoff } from './handoff.js';
import { handleClear } from './clear.js';
import { handleNext } from './next.js';
import { handleThreads } from './threads.js';
import { INBOX_ACTIONS, handleInbox } from './inbox.js';
import { THREAD_MODES } from '../config.js';

/** Handler function type for slash commands. */
export type CommandHandler = (interaction: ChatInputCommandInteraction) => Promise<void>;

/** The /a4d slash command definition. */
const a4dCommand = new SlashCommandBuilder()
  .setName('a4d')
  .setDescription('Agent4Discord commands')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addSubcommand((sub) =>
    sub.setName('init').setDescription('Initialize Agent4Discord in this server')
  )
  .addSubcommand((sub) =>
    sub.setName('resume').setDescription('Resume a stopped session in this channel')
  )
  .addSubcommand((sub) =>
    sub.setName('model')
      .setDescription('Change the model for this session')
      .addStringOption((opt) =>
        opt.setName('model')
          .setDescription('Model to use')
          .setRequired(true)
          .setAutocomplete(true)
      )
  )
  .addSubcommand((sub) =>
    sub.setName('effort')
      .setDescription('Change the reasoning effort for this session')
      .addStringOption((opt) =>
        opt.setName('level')
          .setDescription('Effort level')
          .setRequired(true)
          .addChoices(...EFFORT_LEVELS.map((l) => ({ name: l, value: l })))
      )
  )
  .addSubcommand((sub) =>
    sub.setName('close').setDescription('Stop the session and archive this channel')
  )
  .addSubcommand((sub) =>
    sub.setName('skill')
      .setDescription('List or execute Claude Code slash commands')
      .addStringOption((opt) =>
        opt.setName('command')
          .setDescription('Command to execute (omit to list all)')
          .setRequired(false)
      )
  )
  .addSubcommand((sub) =>
    sub.setName('sh')
      .setDescription('Run a shell command in the session working directory')
      .addStringOption((opt) =>
        opt.setName('command')
          .setDescription('Shell command to execute')
          .setRequired(true)
      )
  )
  .addSubcommand((sub) =>
    sub.setName('browser').setDescription('Open a read-only file browser in a thread')
  )
  .addSubcommand((sub) =>
    sub.setName('permission').setDescription('Change the permission mode for this session')
  )
  .addSubcommand((sub) =>
    sub.setName('fork').setDescription('Fork this session into a new channel')
  )
  .addSubcommand((sub) =>
    sub.setName('handoff')
      .setDescription('Write a handoff folder (YYYY-MM-DD-hhmm-<session name>) for the next session')
      .addStringOption((opt) =>
        opt.setName('dir')
          .setDescription('Where to put handoffs (default: the project\'s .planning/handoff/; remembered)')
          .setRequired(false)
      )
      .addStringOption((opt) =>
        opt.setName('name')
          .setDescription('Session name (default: the one set with "너는 <세션명>")')
          .setRequired(false)
      )
  )
  .addSubcommand((sub) =>
    sub.setName('clear').setDescription('Start a fresh session in this channel (same folder, no history)')
  )
  .addSubcommand((sub) =>
    sub.setName('next')
      .setDescription('Hand off, clear and start this lane again in one go (handoff → clear → "너는 <세션명>")')
      .addStringOption((opt) =>
        opt.setName('message')
          .setDescription('What to tell the new session after "너는 <세션명>" (e.g. what to go on with)')
          .setMaxLength(1000)
          .setRequired(false)
      )
      .addStringOption((opt) =>
        opt.setName('name')
          .setDescription('Session name (default: the one set with "너는 <세션명>")')
          .setRequired(false)
      )
  )
  .addSubcommand((sub) =>
    sub.setName('threads')
      .setDescription('How tool calls are shown: one thread per turn, per call, or hidden')
      .addStringOption((opt) =>
        opt.setName('mode')
          .setDescription('turn = one thread per turn (default), each = per tool call, off = hidden')
          .setRequired(true)
          .addChoices(...THREAD_MODES.map((m) => ({ name: m, value: m })))
      )
  )
  .addSubcommand((sub) =>
    sub.setName('inbox')
      .setDescription('Watch of the project inbox for this lane (.claude/a4d-inbox.json): on by default')
      .addStringOption((opt) =>
        opt.setName('action')
          .setDescription('on, off, or status (default)')
          .setRequired(false)
          .addChoices(...INBOX_ACTIONS.map((a) => ({ name: a, value: a })))
      )
  );

/** Map of command names to their handler functions. */
export const commands = new Map<string, CommandHandler>();

// Register the /a4d command handler with subcommand routing
commands.set('a4d', async (interaction: ChatInputCommandInteraction) => {
  const subcommand = interaction.options.getSubcommand();

  if (subcommand === 'init') {
    await handleInit(interaction);
  } else if (subcommand === 'resume') {
    await handleResume(interaction);
  } else if (subcommand === 'model') {
    await handleModel(interaction);
  } else if (subcommand === 'effort') {
    await handleEffort(interaction);
  } else if (subcommand === 'close') {
    await handleClose(interaction);
  } else if (subcommand === 'skill') {
    await handleSkill(interaction);
  } else if (subcommand === 'sh') {
    await handleSh(interaction);
  } else if (subcommand === 'browser') {
    await handleBrowser(interaction);
  } else if (subcommand === 'permission') {
    await handlePermissionCmd(interaction);
  } else if (subcommand === 'fork') {
    await handleFork(interaction);
  } else if (subcommand === 'handoff') {
    await handleHandoff(interaction);
  } else if (subcommand === 'clear') {
    await handleClear(interaction);
  } else if (subcommand === 'next') {
    await handleNext(interaction);
  } else if (subcommand === 'threads') {
    await handleThreads(interaction);
  } else if (subcommand === 'inbox') {
    await handleInbox(interaction);
  }
});

/**
 * Register slash commands for a specific guild using the Discord REST API.
 */
export async function registerCommands(
  clientId: string,
  token: string,
  guildId: string
): Promise<void> {
  const rest = new REST({ version: '10' }).setToken(token);
  const commandData = [a4dCommand.toJSON()];

  await rest.put(Routes.applicationGuildCommands(clientId, guildId), {
    body: commandData,
  });
}
