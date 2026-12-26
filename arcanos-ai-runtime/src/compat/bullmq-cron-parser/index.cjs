// BullMQ 5 calls parseExpression in both repeat strategies. Parsing stays in cron-parser 5.
const { CronExpressionParser } = require('cron-parser');

exports.parseExpression = (pattern, options) => CronExpressionParser.parse(pattern, options);
