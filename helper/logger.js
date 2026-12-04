export const logger = {
  info(message) {
    console.log(message);
  },
  error(message, context) {
    console.error(message, context);
  },
};
