"use strict";
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ParcelServices = void 0;
const http_status_codes_1 = __importDefault(require("http-status-codes"));
const AppError_1 = require("../../errorHelpers/AppError");
const QueryBuilder_1 = require("../../utils/QueryBuilder");
const user_interface_1 = require("../user/user.interface");
const user_model_1 = require("../user/user.model");
const parcel_constant_1 = require("./parcel.constant");
const parcel_interface_1 = require("./parcel.interface");
const parcel_model_1 = require("./parcel.model");
const createParcelService = (payload, creator) => __awaiter(void 0, void 0, void 0, function* () {
    const { sender } = payload;
    if (!(creator === null || creator === void 0 ? void 0 : creator.userId) || !creator.role) {
        throw new AppError_1.AppError(http_status_codes_1.default.UNAUTHORIZED, "Authentication is required");
    }
    if (!sender) {
        throw new AppError_1.AppError(http_status_codes_1.default.BAD_REQUEST, "Parcel sender is required");
    }
    const isUserExist = yield user_model_1.User.findById(sender);
    if (!isUserExist) {
        throw new AppError_1.AppError(http_status_codes_1.default.CONFLICT, "You are not authorized user to create a parcel!");
    }
    if (creator.role === user_interface_1.Role.SENDER &&
        isUserExist._id.toString() !== String(creator.userId)) {
        throw new AppError_1.AppError(http_status_codes_1.default.FORBIDDEN, "You can only create parcels for yourself");
    }
    if (isUserExist.role === user_interface_1.Role.DELIVERY_MAN ||
        isUserExist.role === user_interface_1.Role.RECIVER) {
        throw new AppError_1.AppError(http_status_codes_1.default.CONFLICT, "You are not authorized user to create a parcel!");
    }
    const parcel = yield parcel_model_1.Parcel.create(payload);
    return parcel;
});
const getAllParcelService = (query, user) => __awaiter(void 0, void 0, void 0, function* () {
    if (!(user === null || user === void 0 ? void 0 : user.userId) || !user.role) {
        throw new AppError_1.AppError(http_status_codes_1.default.UNAUTHORIZED, "Authentication is required");
    }
    const queryBuilder = new QueryBuilder_1.QueryBuilder(parcel_model_1.Parcel.find(), query);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let filterCriteria = {};
    if (user.role === user_interface_1.Role.ADMIN || user.role === user_interface_1.Role.SUPER_ADMIN) {
        filterCriteria = {};
    }
    else if (user.role === user_interface_1.Role.SENDER) {
        filterCriteria = { sender: user.userId };
    }
    else if (user.role === user_interface_1.Role.RECIVER) {
        filterCriteria = { "receiver.email": user.email };
    }
    else if (user.role === user_interface_1.Role.DELIVERY_MAN) {
        filterCriteria = { deliveryMan: user.userId };
    }
    else {
        throw new AppError_1.AppError(http_status_codes_1.default.FORBIDDEN, "Unauthorized role");
    }
    const usersQuery = queryBuilder
        .search(parcel_constant_1.parcelSearchableFields)
        .filter(filterCriteria)
        .sort()
        .fields()
        .selectField("-_id")
        .paginate();
    const [data, meta] = yield Promise.all([
        usersQuery
            .build()
            .populate("sender", "name email phone -_id")
            .populate("deliveryMan", "name email phone")
            .select("-sender.id -sender._id"),
        queryBuilder.getMeta(),
    ]);
    return {
        data,
        meta,
    };
});
const updateParcelService = (req) => __awaiter(void 0, void 0, void 0, function* () {
    var _a;
    const user = req.user;
    // console.log(user);
    const { trkId } = req.params;
    const updateData = req.body;
    // Find the parcel
    const parcel = yield parcel_model_1.Parcel.findOne({ trackingId: trkId });
    if (!parcel) {
        throw new AppError_1.AppError(http_status_codes_1.default.NOT_FOUND, "Parcel not found");
    }
    // Check authorization
    if (user.role === user_interface_1.Role.SENDER && !parcel.sender.equals(user.userId)) {
        throw new AppError_1.AppError(http_status_codes_1.default.FORBIDDEN, "You can only update your own parcels");
    }
    if (user.role === user_interface_1.Role.RECIVER &&
        parcel.receiver.email.toLowerCase() !== String(user.email).toLowerCase()) {
        throw new AppError_1.AppError(http_status_codes_1.default.FORBIDDEN, "You can only confirm parcels addressed to your account");
    }
    if (user.role === user_interface_1.Role.DELIVERY_MAN &&
        (!parcel.deliveryMan || !parcel.deliveryMan.equals(user.userId))) {
        throw new AppError_1.AppError(http_status_codes_1.default.FORBIDDEN, "This parcel is not assigned to you");
    }
    if (updateData.deliveryMan !== undefined &&
        user.role !== user_interface_1.Role.ADMIN &&
        user.role !== user_interface_1.Role.SUPER_ADMIN) {
        throw new AppError_1.AppError(http_status_codes_1.default.FORBIDDEN, "Only admins can assign delivery personnel");
    }
    // Initialize update object
    const update = {};
    const statusLog = {
        status: updateData.currentStatus || parcel.currentStatus,
        updatedBy: user.userId,
        note: updateData.note,
        createdAt: new Date(),
    };
    // Role-based update logic
    switch (user.role) {
        case user_interface_1.Role.ADMIN:
        case user_interface_1.Role.SUPER_ADMIN: {
            // Prepare all possible updates
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const updates = {};
            if (updateData.receiver) {
                Object.entries(updateData.receiver).forEach(([key, value]) => {
                    updates[`receiver.${key}`] = value;
                });
            }
            if (updateData.packageDetails) {
                Object.entries(updateData.packageDetails).forEach(([key, value]) => {
                    updates[`packageDetails.${key}`] = value;
                });
            }
            if (updateData.fee !== undefined)
                updates.fee = updateData.fee;
            if (updateData.expectedDeliveryDate)
                updates.expectedDeliveryDate = updateData.expectedDeliveryDate;
            if (updateData.isBlocked !== undefined)
                updates.isBlocked = updateData.isBlocked;
            if (updateData.deliveryMan !== undefined) {
                if (parcel.currentStatus !== parcel_interface_1.EStatus.REQUESTED &&
                    parcel.currentStatus !== parcel_interface_1.EStatus.APPROVED) {
                    throw new AppError_1.AppError(http_status_codes_1.default.BAD_REQUEST, "Delivery personnel can only be assigned before pickup");
                }
                if (updateData.deliveryMan === null) {
                    updates.deliveryMan = null;
                }
                else {
                    const deliveryUser = yield user_model_1.User.findById(updateData.deliveryMan);
                    if (!deliveryUser ||
                        deliveryUser.role !== user_interface_1.Role.DELIVERY_MAN ||
                        deliveryUser.isActive !== "ACTIVE" ||
                        deliveryUser.isDeleted) {
                        throw new AppError_1.AppError(http_status_codes_1.default.BAD_REQUEST, "Select an active delivery personnel account");
                    }
                    updates.deliveryMan = deliveryUser._id;
                }
            }
            if (updateData.currentStatus) {
                const allowedTransitions = {
                    [parcel_interface_1.EStatus.REQUESTED]: [parcel_interface_1.EStatus.APPROVED, parcel_interface_1.EStatus.CANCELLED],
                    [parcel_interface_1.EStatus.APPROVED]: [parcel_interface_1.EStatus.PICKED, parcel_interface_1.EStatus.CANCELLED],
                    [parcel_interface_1.EStatus.PICKED]: [parcel_interface_1.EStatus.IN_TRANSIT, parcel_interface_1.EStatus.RETURNED],
                    [parcel_interface_1.EStatus.IN_TRANSIT]: [parcel_interface_1.EStatus.DELIVERED, parcel_interface_1.EStatus.RETURNED],
                };
                if (!((_a = allowedTransitions[parcel.currentStatus]) === null || _a === void 0 ? void 0 : _a.includes(updateData.currentStatus))) {
                    throw new AppError_1.AppError(http_status_codes_1.default.BAD_REQUEST, `Cannot change parcel status from ${parcel.currentStatus} to ${updateData.currentStatus}`);
                }
                updates.currentStatus = updateData.currentStatus;
                if (updateData.currentStatus === parcel_interface_1.EStatus.DELIVERED) {
                    updates.actualDeliveryDate = new Date();
                }
            }
            // Only set $set if there are updates
            if (Object.keys(updates).length > 0) {
                update.$set = updates;
            }
            if (updateData.currentStatus) {
                update.$push = { statusLog };
            }
            break;
        }
        case user_interface_1.Role.SENDER: {
            if (!updateData.receiver && !updateData.currentStatus) {
                throw new AppError_1.AppError(http_status_codes_1.default.FORBIDDEN, `You do not have the authority to update ${Object.keys(updateData)}`);
            }
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const updates = {};
            if (updateData.receiver && parcel.currentStatus === parcel_interface_1.EStatus.REQUESTED) {
                Object.entries(updateData.receiver).forEach(([key, value]) => {
                    updates[`receiver.${key}`] = value;
                });
            }
            if (updateData.receiver && parcel.currentStatus !== parcel_interface_1.EStatus.REQUESTED) {
                throw new AppError_1.AppError(http_status_codes_1.default.BAD_REQUEST, "Receiver details can only be changed while the parcel is requested");
            }
            if (updateData.currentStatus && updateData.currentStatus !== parcel_interface_1.EStatus.CANCELLED) {
                throw new AppError_1.AppError(http_status_codes_1.default.FORBIDDEN, "Senders can only cancel requested parcels");
            }
            if (updateData.currentStatus === parcel_interface_1.EStatus.CANCELLED) {
                if (parcel.currentStatus !== parcel_interface_1.EStatus.REQUESTED) {
                    throw new AppError_1.AppError(http_status_codes_1.default.BAD_REQUEST, "You can only cancel requested parcels");
                }
                updates.currentStatus = parcel_interface_1.EStatus.CANCELLED;
                update.$push = {
                    statusLog: {
                        status: parcel_interface_1.EStatus.CANCELLED,
                        updatedBy: user.userId,
                        note: updateData.note || "Cancelled by sender",
                        createdAt: new Date(),
                    },
                };
            }
            if (Object.keys(updates).length > 0) {
                update.$set = updates;
            }
            break;
        }
        //** DELIVERY_MAN will be able to update only currentStatus to PICKED, IN_TRANSIT and DELIVERED *//
        case user_interface_1.Role.DELIVERY_MAN: {
            if (!updateData.currentStatus) {
                throw new AppError_1.AppError(http_status_codes_1.default.FORBIDDEN, `You do not have the authority to update ${Object.keys(updateData)}`);
            }
            const allowedStatuses = [
                parcel_interface_1.EStatus.PICKED,
                parcel_interface_1.EStatus.IN_TRANSIT,
                parcel_interface_1.EStatus.DELIVERED,
            ];
            if (updateData.currentStatus &&
                !allowedStatuses.includes(updateData.currentStatus)) {
                throw new AppError_1.AppError(http_status_codes_1.default.BAD_REQUEST, `You can not update this status ${Object.values(updateData)}`);
            }
            const requiredPreviousStatus = {
                [parcel_interface_1.EStatus.PICKED]: parcel_interface_1.EStatus.APPROVED,
                [parcel_interface_1.EStatus.IN_TRANSIT]: parcel_interface_1.EStatus.PICKED,
                [parcel_interface_1.EStatus.DELIVERED]: parcel_interface_1.EStatus.IN_TRANSIT,
            };
            if (parcel.currentStatus !== requiredPreviousStatus[updateData.currentStatus]) {
                throw new AppError_1.AppError(http_status_codes_1.default.BAD_REQUEST, `Parcel must be ${requiredPreviousStatus[updateData.currentStatus]} before it can be ${updateData.currentStatus}`);
            }
            if (updateData.currentStatus) {
                update.$set = { currentStatus: updateData.currentStatus };
                if (updateData.currentStatus === parcel_interface_1.EStatus.DELIVERED) {
                    update.$set.actualDeliveryDate = new Date();
                }
                update.$push = { statusLog };
            }
            break;
        }
        case user_interface_1.Role.RECIVER: {
            if (!updateData.currentStatus) {
                throw new AppError_1.AppError(http_status_codes_1.default.FORBIDDEN, `You do not have the authority to update ${Object.keys(updateData)}`);
            }
            // Receiver can only update status to DELIVERED
            if (updateData.currentStatus !== parcel_interface_1.EStatus.DELIVERED) {
                throw new AppError_1.AppError(http_status_codes_1.default.BAD_REQUEST, `Receivers can only confirm delivery. Invalid status: ${updateData.currentStatus}`);
            }
            // Additional validation - ensure the package is in a valid state for receiver confirmation
            if (parcel.currentStatus !== parcel_interface_1.EStatus.IN_TRANSIT) {
                throw new AppError_1.AppError(http_status_codes_1.default.BAD_REQUEST, `Cannot confirm delivery. Package must be in transit or out for delivery. Current status: ${parcel.currentStatus}`);
            }
            if (updateData.currentStatus === parcel_interface_1.EStatus.DELIVERED) {
                update.$set = {
                    currentStatus: parcel_interface_1.EStatus.DELIVERED,
                    actualDeliveryDate: new Date(),
                    receiverConfirmationDate: new Date(), // Optional: track when receiver confirmed
                };
                update.$push = {
                    statusLog: {
                        status: parcel_interface_1.EStatus.DELIVERED,
                        updatedBy: user === null || user === void 0 ? void 0 : user.userId,
                        createdAt: new Date(),
                        note: "Delivery confirmed by recipient",
                    },
                };
            }
            break;
        }
        default:
            throw new AppError_1.AppError(http_status_codes_1.default.FORBIDDEN, "Unauthorized role");
    }
    // Perform the update
    const updatedParcel = yield parcel_model_1.Parcel.findOneAndUpdate({ trackingId: trkId }, update, { new: true, runValidators: true })
        .populate("sender", "name email phone")
        .populate("statusLog.updatedBy", "name role")
        .lean();
    if (updatedParcel &&
        updateData.currentStatus === parcel_interface_1.EStatus.DELIVERED &&
        parcel.currentStatus !== parcel_interface_1.EStatus.DELIVERED) {
        yield user_model_1.User.findOneAndUpdate({ email: parcel.receiver.email }, { $addToSet: { deliveryHistory: parcel._id } });
    }
    return { data: updatedParcel };
});
exports.ParcelServices = {
    createParcelService,
    getAllParcelService,
    updateParcelService,
};
