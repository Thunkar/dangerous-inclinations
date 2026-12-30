import Fastify from 'fastify'
import cors from '@fastify/cors'
import websocket from '@fastify/websocket'
import { playerRoutes } from './routes/player.ts'
import { lobbyRoutes } from './routes/lobby.ts'
import { gameRoutes } from './routes/game.ts'
import { recordingRoutes } from './routes/recordings.ts'
import { setupWebSocketRooms } from './websocket/roomHandler.ts'
import { closeRedis } from './services/redis.ts'
import { setLogger } from './services/logger.ts'
import { gameService, recordings, RECORDINGS_DIR } from './services/live.ts'
import { StaleGameError } from './services/gameService.ts'

const fastify = Fastify({
  logger: true,
})

// Services log through Fastify's logger once it exists.
setLogger({
  info: msg => fastify.log.info(msg),
  warn: msg => fastify.log.warn(msg),
  error: msg => fastify.log.error(msg),
})

await fastify.register(cors, {
  origin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  credentials: true,
})

// The largest turn a client sends is about 20 KB; ws closes the socket with
// code 1009 for a message above the limit.
await fastify.register(websocket, { options: { maxPayload: 64 * 1024 } })

// A live game saved under older rules is gone, not broken: 410, as a stale recording is.
fastify.setErrorHandler((error, _request, reply) => {
  if (error instanceof StaleGameError) return reply.code(410).send({ error: error.message })
  return reply.send(error)
})

await fastify.register(playerRoutes)
await fastify.register(lobbyRoutes)
await fastify.register(gameRoutes)
await fastify.register(recordingRoutes)

await setupWebSocketRooms(fastify)

/**
 * Health and liveness. `botInvalidTurns` counts live bot turns the engine
 * rejected (each was replaced by an empty turn so the game could go on);
 * anything above 0 is a bug in the AI or the rules worth chasing.
 *
 * The tick doubles as the retry for finished games whose archive write failed:
 * `pendingFinalizations` is how many are still waiting.
 */
fastify.get('/api/health', async () => {
  let pendingFinalizations = 0
  try {
    ;({ pending: pendingFinalizations } = await recordings.retryPendingFinalizations())
  } catch (error) {
    fastify.log.error({ error }, 'Failed to retry pending recording finalizations')
  }
  return {
    status: 'ok',
    uptimeSeconds: Math.round(process.uptime()),
    botInvalidTurns: gameService.getBotInvalidTurnCount(),
    pendingFinalizations,
    recordingsDir: RECORDINGS_DIR,
  }
})

const signals = ['SIGINT', 'SIGTERM']
signals.forEach(signal => {
  process.on(signal, async () => {
    fastify.log.info(`Received ${signal}, shutting down gracefully...`)
    await closeRedis()
    await fastify.close()
    process.exit(0)
  })
})

const start = async () => {
  try {
    const port = parseInt(process.env.PORT || '3000')
    const host = process.env.HOST || '0.0.0.0'

    await fastify.listen({ port, host })
    fastify.log.info(`Server listening on ${host}:${port}`)
  } catch (err) {
    fastify.log.error(err)
    await closeRedis()
    process.exit(1)
  }
}

start()
