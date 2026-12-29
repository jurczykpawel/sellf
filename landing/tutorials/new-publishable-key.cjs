// The recording stack takes STRIPE_* from .env.local (the old account); the film's panel runs with the new account's publishable key.
process.env.STRIPE_PUBLISHABLE_KEY = process.env.SELLF_FILM_NEW_PUBLISHABLE_KEY;
