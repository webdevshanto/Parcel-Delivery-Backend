import { Request } from "express";
import httpStatus from "http-status-codes";
import { JwtPayload } from "jsonwebtoken";
import { AppError } from "../../errorHelpers/AppError";
import { QueryBuilder } from "../../utils/QueryBuilder";
import { Role } from "../user/user.interface";
import { User } from "../user/user.model";
import { parcelSearchableFields } from "./parcel.constant";
import { EStatus, IMongoUpdate, IParcel, IStatusLog } from "./parcel.interface";
import { Parcel } from "./parcel.model";

const createParcelService = async (
  payload: Partial<IParcel>,
  creator: JwtPayload | undefined
) => {
  const { sender } = payload;

  if (!creator?.userId || !creator.role) {
    throw new AppError(httpStatus.UNAUTHORIZED, "Authentication is required");
  }

  if (!sender) {
    throw new AppError(httpStatus.BAD_REQUEST, "Parcel sender is required");
  }

  const isUserExist = await User.findById(sender);

  if (!isUserExist) {
    throw new AppError(
      httpStatus.CONFLICT,
      "You are not authorized user to create a parcel!"
    );
  }

  if (
    creator.role === Role.SENDER &&
    isUserExist._id.toString() !== String(creator.userId)
  ) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      "You can only create parcels for yourself"
    );
  }

  if (
    isUserExist.role === Role.DELIVERY_MAN ||
    isUserExist.role === Role.RECIVER
  ) {
    throw new AppError(
      httpStatus.CONFLICT,
      "You are not authorized user to create a parcel!"
    );
  }

  const parcel = await Parcel.create(payload);

  return parcel;
};

const getAllParcelService = async (
  query: Record<string, string>,
  user: JwtPayload | undefined
) => {
  if (!user?.userId || !user.role) {
    throw new AppError(httpStatus.UNAUTHORIZED, "Authentication is required");
  }

  const queryBuilder = new QueryBuilder(Parcel.find(), query);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let filterCriteria: Record<string, any> = {};

  if (user.role === Role.ADMIN || user.role === Role.SUPER_ADMIN) {
    filterCriteria = {};
  } else if (user.role === Role.SENDER) {
    filterCriteria = { sender: user.userId };
  } else if (user.role === Role.RECIVER) {
    filterCriteria = { "receiver.email": user.email };
  } else if (user.role === Role.DELIVERY_MAN) {
    filterCriteria = { deliveryMan: user.userId };
  } else {
    throw new AppError(httpStatus.FORBIDDEN, "Unauthorized role");
  }

  const usersQuery = queryBuilder
    .search(parcelSearchableFields)
    .filter(filterCriteria)
    .sort()
    .fields()
    .selectField("-_id")
    .paginate();

  const [data, meta] = await Promise.all([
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
};

const updateParcelService = async (req: Request) => {
  const user = req.user as JwtPayload;

  // console.log(user);
  const { trkId } = req.params;
  const updateData = req.body;

  // Find the parcel
  const parcel = await Parcel.findOne({ trackingId: trkId });
  if (!parcel) {
    throw new AppError(httpStatus.NOT_FOUND, "Parcel not found");
  }

  // Check authorization
  if (user.role === Role.SENDER && !parcel.sender.equals(user.userId)) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      "You can only update your own parcels"
    );
  }

  if (
    user.role === Role.RECIVER &&
    parcel.receiver.email.toLowerCase() !== String(user.email).toLowerCase()
  ) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      "You can only confirm parcels addressed to your account"
    );
  }

  if (
    user.role === Role.DELIVERY_MAN &&
    (!parcel.deliveryMan || !parcel.deliveryMan.equals(user.userId))
  ) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      "This parcel is not assigned to you"
    );
  }

  if (
    updateData.deliveryMan !== undefined &&
    user.role !== Role.ADMIN &&
    user.role !== Role.SUPER_ADMIN
  ) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      "Only admins can assign delivery personnel"
    );
  }

  // Initialize update object
  const update: IMongoUpdate = {};
  const statusLog: IStatusLog = {
    status: updateData.currentStatus || parcel.currentStatus,
    updatedBy: user.userId,
    note: updateData.note,
    createdAt: new Date(),
  };

  // Role-based update logic
  switch (user.role) {
    case Role.ADMIN:
    case Role.SUPER_ADMIN: {
      // Prepare all possible updates
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const updates: Record<string, any> = {};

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

      if (updateData.fee !== undefined) updates.fee = updateData.fee;
      if (updateData.expectedDeliveryDate)
        updates.expectedDeliveryDate = updateData.expectedDeliveryDate;
      if (updateData.isBlocked !== undefined)
        updates.isBlocked = updateData.isBlocked;
      if (updateData.deliveryMan !== undefined) {
        if (
          parcel.currentStatus !== EStatus.REQUESTED &&
          parcel.currentStatus !== EStatus.APPROVED
        ) {
          throw new AppError(
            httpStatus.BAD_REQUEST,
            "Delivery personnel can only be assigned before pickup"
          );
        }

        if (updateData.deliveryMan === null) {
          updates.deliveryMan = null;
        } else {
          const deliveryUser = await User.findById(updateData.deliveryMan);
          if (
            !deliveryUser ||
            deliveryUser.role !== Role.DELIVERY_MAN ||
            deliveryUser.isActive !== "ACTIVE" ||
            deliveryUser.isDeleted
          ) {
            throw new AppError(
              httpStatus.BAD_REQUEST,
              "Select an active delivery personnel account"
            );
          }
          updates.deliveryMan = deliveryUser._id;
        }
      }
      if (updateData.currentStatus) {
        const allowedTransitions: Partial<Record<EStatus, EStatus[]>> = {
          [EStatus.REQUESTED]: [EStatus.APPROVED, EStatus.CANCELLED],
          [EStatus.APPROVED]: [EStatus.PICKED, EStatus.CANCELLED],
          [EStatus.PICKED]: [EStatus.IN_TRANSIT, EStatus.RETURNED],
          [EStatus.IN_TRANSIT]: [EStatus.DELIVERED, EStatus.RETURNED],
        };
        if (
          !allowedTransitions[parcel.currentStatus]?.includes(
            updateData.currentStatus
          )
        ) {
          throw new AppError(
            httpStatus.BAD_REQUEST,
            `Cannot change parcel status from ${parcel.currentStatus} to ${updateData.currentStatus}`
          );
        }
        updates.currentStatus = updateData.currentStatus;
        if (updateData.currentStatus === EStatus.DELIVERED) {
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

    case Role.SENDER: {
      if (!updateData.receiver && !updateData.currentStatus) {
        throw new AppError(
          httpStatus.FORBIDDEN,
          `You do not have the authority to update ${Object.keys(updateData)}`
        );
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const updates: Record<string, any> = {};

      if (updateData.receiver && parcel.currentStatus === EStatus.REQUESTED) {
        Object.entries(updateData.receiver).forEach(([key, value]) => {
          updates[`receiver.${key}`] = value;
        });
      }

      if (updateData.receiver && parcel.currentStatus !== EStatus.REQUESTED) {
        throw new AppError(
          httpStatus.BAD_REQUEST,
          "Receiver details can only be changed while the parcel is requested"
        );
      }

      if (updateData.currentStatus && updateData.currentStatus !== EStatus.CANCELLED) {
        throw new AppError(
          httpStatus.FORBIDDEN,
          "Senders can only cancel requested parcels"
        );
      }

      if (updateData.currentStatus === EStatus.CANCELLED) {
        if (parcel.currentStatus !== EStatus.REQUESTED) {
          throw new AppError(
            httpStatus.BAD_REQUEST,
            "You can only cancel requested parcels"
          );
        }
        updates.currentStatus = EStatus.CANCELLED;
        update.$push = {
          statusLog: {
            status: EStatus.CANCELLED,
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
    case Role.DELIVERY_MAN: {
      if (!updateData.currentStatus) {
        throw new AppError(
          httpStatus.FORBIDDEN,
          `You do not have the authority to update ${Object.keys(updateData)}`
        );
      }

      const allowedStatuses = [
        EStatus.PICKED,
        EStatus.IN_TRANSIT,
        EStatus.DELIVERED,
      ];

      if (
        updateData.currentStatus &&
        !allowedStatuses.includes(updateData.currentStatus)
      ) {
        throw new AppError(
          httpStatus.BAD_REQUEST,
          `You can not update this status ${Object.values(updateData)}`
        );
      }

      const requiredPreviousStatus: Record<string, EStatus> = {
        [EStatus.PICKED]: EStatus.APPROVED,
        [EStatus.IN_TRANSIT]: EStatus.PICKED,
        [EStatus.DELIVERED]: EStatus.IN_TRANSIT,
      };
      if (parcel.currentStatus !== requiredPreviousStatus[updateData.currentStatus]) {
        throw new AppError(
          httpStatus.BAD_REQUEST,
          `Parcel must be ${requiredPreviousStatus[updateData.currentStatus]} before it can be ${updateData.currentStatus}`
        );
      }

      if (updateData.currentStatus) {
        update.$set = { currentStatus: updateData.currentStatus };
        if (updateData.currentStatus === EStatus.DELIVERED) {
          update.$set.actualDeliveryDate = new Date();
        }
        update.$push = { statusLog };
      }
      break;
    }
    case Role.RECIVER: {
      if (!updateData.currentStatus) {
        throw new AppError(
          httpStatus.FORBIDDEN,
          `You do not have the authority to update ${Object.keys(updateData)}`
        );
      }

      // Receiver can only update status to DELIVERED
      if (updateData.currentStatus !== EStatus.DELIVERED) {
        throw new AppError(
          httpStatus.BAD_REQUEST,
          `Receivers can only confirm delivery. Invalid status: ${updateData.currentStatus}`
        );
      }

      // Additional validation - ensure the package is in a valid state for receiver confirmation
      if (parcel.currentStatus !== EStatus.IN_TRANSIT) {
        throw new AppError(
          httpStatus.BAD_REQUEST,
          `Cannot confirm delivery. Package must be in transit or out for delivery. Current status: ${parcel.currentStatus}`
        );
      }

      if (updateData.currentStatus === EStatus.DELIVERED) {
        update.$set = {
          currentStatus: EStatus.DELIVERED,
          actualDeliveryDate: new Date(),
          receiverConfirmationDate: new Date(), // Optional: track when receiver confirmed
        };
        update.$push = {
          statusLog: {
            status: EStatus.DELIVERED,
            updatedBy: user?.userId,
            createdAt: new Date(),
            note: "Delivery confirmed by recipient",
          },
        };
      }
      break;
    }

    default:
      throw new AppError(httpStatus.FORBIDDEN, "Unauthorized role");
  }

  // Perform the update
  const updatedParcel = await Parcel.findOneAndUpdate(
    { trackingId: trkId },
    update,
    { new: true, runValidators: true }
  )
    .populate("sender", "name email phone")
    .populate("statusLog.updatedBy", "name role")
    .lean();

  if (
    updatedParcel &&
    updateData.currentStatus === EStatus.DELIVERED &&
    parcel.currentStatus !== EStatus.DELIVERED
  ) {
    await User.findOneAndUpdate(
      { email: parcel.receiver.email },
      { $addToSet: { deliveryHistory: parcel._id } }
    );
  }

  return { data: updatedParcel };
};

export const ParcelServices = {
  createParcelService,
  getAllParcelService,
  updateParcelService,
};
